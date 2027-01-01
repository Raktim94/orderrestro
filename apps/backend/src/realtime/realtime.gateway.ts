import { isRevoked } from '../auth/jwt.strategy';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { BranchAccessService } from '../common/services/branch-access.service';
import { PrismaService } from '../prisma/prisma.service';

/** What the gateway remembers about an admitted socket, to re-check it later. */
interface SocketData {
  token?: string;
  userId?: string;
  restaurantId?: string;
  deviceId?: string | null;
}

// One gateway, room-per-branch — KDS/table-status/order-tracking all join
// the branch room they care about and get pushed events by name
// ("kot.updated", "table.updated", "order.updated"). Kept as a single
// injectable service (not split per concern) until there's a real reason
// to scale gateways independently.
//
// CORS: explicit origin (same env var main.ts uses for the REST API), not
// `origin: true` — the WS handshake's initial polling request is a normal
// CORS-checked HTTP request, and `origin: true` + `credentials: true`
// together would reflect any calling origin while still allowing the
// session cookie through, which defeats the point of restricting origins at
// all on the REST side.
@Injectable()
@WebSocketGateway({
  cors: {
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:1995',
    credentials: true,
  },
})
export class RealtimeGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private sweepTimer?: NodeJS.Timeout;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  // Every other realtime event (KOT contents, table/order status, customer
  // names) is scoped to whichever branch room a socket joins — before this
  // fix, `handleConnection` trusted the client-supplied `branchId` query
  // param outright with no session check at all, so any unauthenticated
  // client could pass `?branchId=<any-id>` and silently receive another
  // restaurant's live KDS/order/table stream. This now requires the same
  // httpOnly session cookie every REST call needs, and cross-checks the
  // requested branch against the authenticated user's own restaurant via
  // the same BranchAccessService REST controllers use — a socket that
  // fails either check is disconnected before joining any room.
  async handleConnection(client: Socket) {
    try {
      const token = this.extractSessionCookie(client);
      if (!token) throw new Error('No session cookie');

      const user = await this.authenticate(token);
      const data = client.data as SocketData;
      data.token = token;
      data.userId = user.id;
      data.restaurantId = user.restaurantId;
      data.deviceId = user.deviceId;

      const branchId = client.handshake.query.branchId;
      if (typeof branchId !== 'string' || !branchId) {
        throw new Error('Missing branchId');
      }
      await this.branchAccess.assertAccess(user.restaurantId, branchId);

      await client.join(this.branchRoom(branchId));
      // Every socket also joins a room keyed to its own authenticated user
      // id, independent of which branch it's viewing — this is what lets
      // notifications.service.ts target a specific user (or a resolved set
      // of permission-holding users) without leaking to every other socket
      // sitting in the same branch room. `emitToBranch` stays intentionally
      // broad (table/KOT/order state genuinely is "everyone on this
      // branch"); a permission-gated notification (e.g. "kitchen only") is
      // NOT everyone-in-branch, so it must never go out via emitToBranch.
      await client.join(this.userRoom(user.id));
    } catch (err) {
      this.logger.warn(
        `Rejecting realtime connection: ${err instanceof Error ? err.message : String(err)}`,
      );
      client.disconnect(true);
    }
  }

  handleDisconnect() {
    // socket.io removes room membership automatically on disconnect
  }

  onModuleInit() {
    // An open socket outlives the request that admitted it, so a session that
    // expires, is revoked, or belongs to a phone or account switched off since
    // must be cut here rather than waiting for the client to reconnect.
    this.sweepTimer = setInterval(() => {
      void this.revalidateSockets();
    }, 30_000);
    this.sweepTimer.unref();
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /**
   * The same checks JwtStrategy applies to every REST call: signature and
   * expiry, account active, sessions not revoked, and the phone the session
   * was issued to not removed by the owner.
   */
  private async authenticate(token: string) {
    const payload = this.jwt.verify<{
      sub: string;
      ms?: number;
      did?: string;
    }>(token);
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user || !user.isActive) throw new Error('Session no longer valid');
    if (isRevoked(payload.ms, user.sessionsValidFrom))
      throw new Error('Session was revoked');
    if (payload.did) {
      const device = await this.prisma.posDevice.findUnique({
        where: {
          restaurantId_deviceId: {
            restaurantId: user.restaurantId,
            deviceId: payload.did,
          },
        },
        select: { revokedAt: true },
      });
      if (device?.revokedAt) throw new Error('Device was removed');
    }
    return {
      id: user.id,
      restaurantId: user.restaurantId,
      deviceId: payload.did ?? null,
    };
  }

  private async revalidateSockets() {
    try {
      const sockets = await this.server?.fetchSockets();
      if (!sockets?.length) return;
      // One check per distinct session token, not per tab.
      const verdict = new Map<string, boolean>();
      for (const s of sockets) {
        const token = (s.data as SocketData | undefined)?.token;
        if (!token) continue;
        let ok = verdict.get(token);
        if (ok === undefined) {
          ok = await this.authenticate(token).then(
            () => true,
            () => false,
          );
          verdict.set(token, ok);
        }
        if (!ok) s.disconnect(true);
      }
    } catch (err) {
      this.logger.warn(`Socket re-check failed: ${String(err)}`);
    }
  }

  /** Closes every live connection of one account (switched off, password changed). */
  disconnectUser(userId: string) {
    this.server?.in(this.userRoom(userId)).disconnectSockets(true);
  }

  /** Closes every live connection that was signed in on one phone. */
  async disconnectDevice(restaurantId: string, deviceId: string) {
    const sockets = await this.server?.fetchSockets();
    for (const s of sockets ?? []) {
      const d = s.data as SocketData | undefined;
      if (d?.restaurantId === restaurantId && d?.deviceId === deviceId)
        s.disconnect(true);
    }
  }

  emitToBranch(branchId: string, event: string, payload: unknown) {
    this.server.to(this.branchRoom(branchId)).emit(event, payload);
  }

  // Targets exactly the given users' sockets (wherever/whichever branch
  // they're currently viewing), regardless of branch-room membership. Used
  // by NotificationsService so a permission-gated or single-recipient
  // notification only reaches the staff it's actually meant for, not every
  // socket connected to that branch.
  emitToUsers(userIds: string[], event: string, payload: unknown) {
    if (userIds.length === 0) return;
    this.server.to(userIds.map((id) => this.userRoom(id))).emit(event, payload);
  }

  private branchRoom(branchId: string) {
    return `branch:${branchId}`;
  }

  private userRoom(userId: string) {
    return `user:${userId}`;
  }

  private extractSessionCookie(client: Socket): string | null {
    const raw = client.handshake.headers.cookie;
    if (!raw) return null;
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      if (name === 'nodedr_session') {
        return decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
    return null;
  }
}
