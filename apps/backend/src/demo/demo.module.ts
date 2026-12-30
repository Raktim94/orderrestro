import {
  Controller,
  Get,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestMiddleware,
  NestModule,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ApiTags } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';

export const isDemo = () => process.env.DEMO_MODE === 'true';

// Anything a public visitor could use to hurt the server or other people. Matched against the path under /api.
// Writes to these are blocked; reads are allowed except where DENY_READ says otherwise.
const DENY = [
  /^\/v1\/(users|roles|api-keys|staff-api-keys|integration-api-keys|mcp|webhooks|backups?|sync|integrations?|integration-hub|payment-gateways|updates?|report-schedules|verifactu|mydata)(\/|$)/,
  /^\/v1\/ai\/execute-action$/, // runs MCP tools, including ones that create staff accounts
  /^\/v1\/(marketing\/campaigns\/[^/]+|reservations\/reminders)\/send$/, // messages real people
  /^\/v1\/auth\/(password|change-password|two-factor|2fa|pin|me)(\/|$)/,
  /^\/v1\/settings\/(email|smtp|printers?)(\/|$)/,
  /upload|\/media\b|\/photo\b|\/import|\/documents\/[^/]+\/files/,
  /^\/v1\/paging\/buzzers\/[^/]+\/test$/, // test calls could hit a webhook address
];

// Closed for every method, reads included. The first entry is data that is
// the response itself (a full database dump, which the demo owner's rights
// would otherwise allow); the second is the self-update route, which sits
// under /v1/system and so escapes the anchored list above.
const DENY_READ = [
  /^\/v1\/backups(\/export|\/[^/]+\/download)?$/,
  /^\/v1\/system\/update\/apply$/,
];

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The path the router will match, under /api. Express ignores letter case and a
 * trailing slash, and accepts `http://host/path` as a request target, so the
 * deny list has to ignore them too.
 */
export const routedPath = (originalUrl: string) =>
  originalUrl
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '')
    .split(/[?#]/)[0]
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/^\/api/, '');

/** Exposed for tests: is this path/method off-limits in the public demo? */
export const demoRestricted = (path: string, method: string) => {
  const deny = SAFE_METHODS.has(method) ? DENY_READ : [...DENY, ...DENY_READ];
  return deny.some((r) => r.test(path));
};

@Injectable()
export class DemoGuardMiddleware implements NestMiddleware {
  constructor(private readonly jwt: JwtService) {}
  use(req: Request, res: Response, next: NextFunction) {
    if (!isDemo()) return next();
    // Read the cookie exactly as JwtStrategy does (cookie-parser). A second parser
    // here would let a quoted or encoded cookie sign in without being fenced.
    const raw = (req.cookies as Record<string, string> | undefined)
      ?.nodedr_session;
    if (!raw) return next();
    let demo = false;
    try {
      demo = this.jwt.verify<{ demo?: boolean }>(raw).demo === true;
    } catch {
      /* not a valid session: the normal auth guard deals with it */
    }
    if (!demo) return next();
    // originalUrl, not req.path: inside middleware mounted on '*', path is relative to the mount point.
    const path = routedPath(req.originalUrl);
    if (demoRestricted(path, req.method)) {
      return void res.status(403).json({
        message: 'This is switched off in the public demo.',
        code: 'DEMO_RESTRICTED',
        statusCode: 403,
      });
    }
    next();
  }
}

@ApiTags('demo')
@Controller('v1/public')
export class DemoController {
  /** Tells the web app whether this is the public demo, and when it next resets (every DEMO_RESET_HOURS from midnight UTC). */
  @Get('demo-info')
  info() {
    if (!isDemo()) return { demo: false };
    const hours = Math.max(1, Number(process.env.DEMO_RESET_HOURS) || 3);
    const now = new Date();
    const next = new Date(now);
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(Math.floor(now.getUTCHours() / hours) * hours + hours);
    return {
      demo: true,
      resetEveryHours: hours,
      nextResetAt: next.toISOString(),
    };
  }
}

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
      }),
    }),
  ],
  controllers: [DemoController],
  providers: [DemoGuardMiddleware],
})
export class DemoModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(DemoGuardMiddleware).forRoutes('*');
  }
}
