import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  CustomerAddressDto,
  CustomerAddressUpdateDto,
  CustomerDto,
} from '@nodedr-restaurant/types';
import {
  normalisePhone,
  phoneDigits,
  phoneKey,
  phonesMatch,
} from '../../common/phone';
import { PrismaService } from '../../prisma/prisma.service';

type CustomerDb = Pick<Prisma.TransactionClient, 'customer'>;

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  list(branchId: string, search?: string) {
    // Phones are stored canonical (digits), so a formatted search term
    // ("98765 43210") also needs its digit-only form as a condition —
    // otherwise newly saved customers are unfindable by formatted input.
    // The raw term stays for legacy formatted rows.
    const digitsTerm = search ? phoneDigits(search) : '';
    return this.prisma.customer.findMany({
      where: {
        branchId,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { phone: { contains: search } },
                ...(digitsTerm.length >= 4
                  ? [{ phone: { contains: digitsTerm } }]
                  : []),
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getById(branchId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, branchId },
      include: {
        orders: {
          where: { status: 'PAID' },
          orderBy: { billedAt: 'desc' },
          take: 20,
          select: {
            id: true,
            orderNumber: true,
            totalAmount: true,
            billedAt: true,
          },
        },
        giftCards: true,
        addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] },
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    return customer;
  }

  // An empty PIN code means "none", stored as null. Phones are stored in
  // canonical digits form so later lookups compare like with like.
  private clean(dto: Partial<CustomerDto>) {
    const cleaned: Omit<Partial<CustomerDto>, 'pincode'> & {
      pincode?: string | null;
      phoneKey?: string | null;
    } = { ...dto };
    if (cleaned.pincode !== undefined)
      cleaned.pincode = cleaned.pincode || null;
    if (typeof cleaned.phone === 'string' && cleaned.phone.trim() !== '') {
      cleaned.phone = normalisePhone(cleaned.phone);
    }
    // Keep the indexed identity key in step with whatever phone is
    // written. Only a real string counts: an explicitly-undefined phone
    // (partial form state) must not wipe the key of the stored number.
    if (typeof cleaned.phone === 'string')
      cleaned.phoneKey = phoneKey(cleaned.phone);
    return cleaned;
  }

  // Customers in this branch whose stored phone matches the identity key
  // (last-10-digits), oldest first. The indexed phoneKey equality is the
  // fast path at any table size; the sweep below it only runs when the
  // keyed rows yield no actual match, covering rows written before the
  // key existed (or with a stale key) without penalizing the fast path.
  private async phoneMatches(
    db: CustomerDb,
    branchId: string,
    rawPhone: string | null | undefined,
  ) {
    const key = phoneKey(rawPhone);
    if (!key) return [];
    const keyed = await db.customer.findMany({
      where: { branchId, phoneKey: key },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    const matched = keyed.filter((r) => phonesMatch(r.phone, rawPhone));
    if (matched.length > 0) return matched;
    const sweep = await db.customer.findMany({
      where: {
        branchId,
        phoneKey: null,
        phone: { not: null, contains: key.slice(-5) },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    return sweep.filter((r) => phonesMatch(r.phone, rawPhone));
  }

  // Till lookup in one round trip: exact matches for the full number
  // (customers, for auto-attach when there is exactly one) plus prefix
  // suggestions while a shorter number is still being typed (names and
  // addresses for the cashier to tap). The POS decides: exactly one exact
  // → attach and reuse; several or suggestions → staff pick; none →
  // free-text entry (nothing is guessed from a partial number).
  async findByPhone(branchId: string, rawPhone: string) {
    const digits = phoneDigits(rawPhone);
    const key = phoneKey(rawPhone);
    const select: Prisma.CustomerSelect = {
      id: true,
      name: true,
      phone: true,
      email: true,
      loyaltyPoints: true,
      walletBalance: true,
      status: true,
      allergies: true,
      addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] },
    };
    type LookupCustomer = Omit<
      Awaited<
        ReturnType<
          typeof this.prisma.customer.findMany<{ select: typeof select }>
        >
      >[number],
      'walletBalance'
    > & { walletBalance: number };

    let customers: LookupCustomer[] = [];
    if (key) {
      const keyed = await this.prisma.customer.findMany({
        where: { branchId, phoneKey: key },
        orderBy: { createdAt: 'asc' },
        take: 50,
        select,
      });
      let matched = keyed.filter((r) => phonesMatch(r.phone, rawPhone));
      if (matched.length === 0) {
        const sweep = await this.prisma.customer.findMany({
          where: {
            branchId,
            phoneKey: null,
            phone: { not: null, contains: key.slice(-5) },
          },
          orderBy: { createdAt: 'asc' },
          take: 50,
          select,
        });
        matched = sweep.filter((r) => phonesMatch(r.phone, rawPhone));
      }
      customers = matched.map((r) => ({
        ...r,
        walletBalance: Number(r.walletBalance),
      }));
    }

    let suggestions: LookupCustomer[] = [];
    if (customers.length === 0 && digits.length >= 4 && digits.length < 10) {
      const prefixes = [
        ...new Set(
          [digits, digits.startsWith('91') ? digits.slice(2) : ''].filter(
            (p) => p.length >= 4,
          ),
        ),
      ];
      if (prefixes.length > 0) {
        const rows = await this.prisma.customer.findMany({
          where: {
            branchId,
            phone: { not: null },
            OR: prefixes.map((p) => ({ phoneKey: { startsWith: p } })),
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select,
        });
        const exactIds = new Set(customers.map((c) => c.id));
        suggestions = rows
          .filter(
            (r) =>
              !exactIds.has(r.id) &&
              prefixes.some((p) => phoneKey(r.phone)?.startsWith(p)),
          )
          .slice(0, 5)
          .map((r) => ({ ...r, walletBalance: Number(r.walletBalance) }));
      }
    }

    return { customers, suggestions };
  }

  // Resolve the customer for a new order inside its transaction: an
  // explicit customerId always wins; otherwise a unique phone match links
  // (backfilling a missing name), no match creates a record only when a
  // name was captured, and ambiguous phones stay guest orders for staff
  // to attach at checkout. Till-created records start opted out of
  // marketing — a billing phone number is not campaign consent.
  async resolveForOrder(
    tx: Prisma.TransactionClient,
    branchId: string,
    input: {
      customerId?: string | null;
      phone?: string | null;
      name?: string | null;
    },
  ): Promise<string | null> {
    if (input.customerId) return input.customerId;
    const key = phoneKey(input.phone);
    if (!key) return null;
    // Serialize same-number first-time orders across tills (see create()).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${branchId}), hashtext(${key}))`;
    const matches = await this.phoneMatches(tx, branchId, input.phone);
    if (matches.length === 1) {
      const [customer] = matches;
      if (!customer.name && input.name?.trim()) {
        await tx.customer.update({
          where: { id: customer.id },
          data: { name: input.name.trim() },
        });
      }
      return customer.id;
    }
    if (matches.length > 1 || !input.name?.trim()) return null;
    const created = await tx.customer.create({
      data: {
        branchId,
        name: input.name.trim(),
        phone: normalisePhone(input.phone ?? ''),
        phoneKey: key,
        marketingOptOut: true,
      },
      select: { id: true },
    });
    return created.id;
  }

  async create(branchId: string, dto: CustomerDto) {
    const data = this.clean(dto);
    // Same number typed twice, in any format, is the same customer:
    // return the existing record instead of minting a duplicate that
    // would split loyalty, wallet and dues across two profiles. The
    // advisory lock serializes same-number creates across tills so the
    // check-then-create cannot race into two rows.
    if (typeof data.phone === 'string' && data.phone.trim() !== '') {
      const key = phoneKey(data.phone);
      if (key) {
        return this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${branchId}), hashtext(${key}))`;
          const existing = await this.phoneMatches(tx, branchId, data.phone);
          if (existing.length > 0) return existing[0];
          return tx.customer.create({ data: { ...data, branchId } });
        });
      }
    }
    return this.prisma.customer.create({
      data: { ...data, branchId },
    });
  }

  async update(branchId: string, id: string, dto: Partial<CustomerDto>) {
    await this.assertInBranch(branchId, id);
    return this.prisma.customer.update({
      where: { id },
      data: this.clean(dto),
    });
  }

  // Orders, gift cards and points ledger entries retain their history when
  // the database detaches them from the deleted profile.
  async remove(branchId: string, id: string) {
    await this.assertInBranch(branchId, id);
    await this.prisma.customer.delete({ where: { id } });
    return { ok: true };
  }

  // ---- Saved delivery addresses -------------------------------------------

  async listAddresses(branchId: string, customerId: string) {
    await this.assertInBranch(branchId, customerId);
    return this.prisma.customerAddress.findMany({
      where: { customerId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
  }

  async addAddress(
    branchId: string,
    customerId: string,
    dto: CustomerAddressDto,
  ) {
    await this.assertInBranch(branchId, customerId);
    return this.prisma.$transaction(async (tx) => {
      const count = await tx.customerAddress.count({ where: { customerId } });
      // The first address is the default; asking for a new default demotes
      // the old one in the same transaction so there is only ever one.
      const isDefault = count === 0 || dto.isDefault === true;
      if (isDefault) {
        await tx.customerAddress.updateMany({
          where: { customerId },
          data: { isDefault: false },
        });
      }
      return tx.customerAddress.create({
        data: { ...dto, customerId, isDefault },
      });
    });
  }

  async updateAddress(
    branchId: string,
    customerId: string,
    addressId: string,
    dto: CustomerAddressUpdateDto,
  ) {
    await this.assertInBranch(branchId, customerId);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.customerAddress.findFirst({
        where: { id: addressId, customerId },
      });
      if (!existing) throw new NotFoundException('Address not found');
      if (dto.isDefault === true) {
        await tx.customerAddress.updateMany({
          where: { customerId, NOT: { id: addressId } },
          data: { isDefault: false },
        });
      }
      // Never leave a customer with addresses but no default.
      const data =
        dto.isDefault === false && existing.isDefault
          ? { ...dto, isDefault: true }
          : dto;
      return tx.customerAddress.update({ where: { id: addressId }, data });
    });
  }

  async removeAddress(branchId: string, customerId: string, addressId: string) {
    await this.assertInBranch(branchId, customerId);
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.customerAddress.findFirst({
        where: { id: addressId, customerId },
      });
      if (!existing) throw new NotFoundException('Address not found');
      await tx.customerAddress.delete({ where: { id: addressId } });
      if (existing.isDefault) {
        const next = await tx.customerAddress.findFirst({
          where: { customerId },
          orderBy: { createdAt: 'asc' },
        });
        if (next) {
          await tx.customerAddress.update({
            where: { id: next.id },
            data: { isDefault: true },
          });
        }
      }
    });
    return { ok: true };
  }

  private async assertInBranch(branchId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, branchId },
    });
    if (!customer) throw new NotFoundException('Customer not found');
  }
}
