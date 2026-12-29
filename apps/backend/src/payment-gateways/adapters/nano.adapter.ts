import { randomInt } from 'crypto';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import {
  GatewayError,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type GatewayContext,
  type PaymentGatewayAdapter,
  type RemoteStatus,
  type TestOutcome,
  type VerifiedWebhook,
} from './adapter';
import { gatewayFetch } from './http';
import { fromMinor } from '../money';

// Nano (XNO), paid straight to the restaurant's own address. Docs read 2026-12-29:
//   https://docs.nano.org/commands/rpc-protocol/
//   https://docs.nano.org/integration-guides/the-basics/#uri-and-qr-code-standards
// There is no processor, no account and no secret: the server only watches an
// address on a Nano node and never holds a key. Nano transfers carry no memo,
// so each payment asks for its own exact amount (the total in XNO rounded up
// to 0.001, plus a tag of 0.000001..0.000999). Six decimals can be typed by
// hand or sent from an exchange, not only scanned. The outcome comes from
// `fetchStatus`: a confirmed send of exactly that amount to the address, made
// after the payment was created. There is no webhook.

export const NANO_DEFAULT_RPC = 'https://rainstorm.city/api';
const RATE_URLS = [
  'https://latest.currency-api.pages.dev/v1/currencies',
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies',
];
const COINGECKO_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=nano&vs_currencies=';
/** Rate sources may differ by at most this much before a quote is refused. */
export const NANO_RATE_TOLERANCE = 0.05;
/** The rate is fixed when the payment is made, so the quote is short-lived. */
export const NANO_QUOTE_SECONDS = 15 * 60;
/** A node's clock may differ from ours by this much. */
const CLOCK_SKEW_SECONDS = 120;
const ADDRESS = /^(?:nano|xrb)_([13][13456789abcdefghijkmnopqrstuwxyz]{59})$/;

export function normalizeNanoAddress(value: string): string | null {
  const m = ADDRESS.exec(value.trim());
  return m ? `nano_${m[1]}` : null;
}

/** XNO rounded up to 0.001, plus the tag in millionths, as a raw string (1 XNO = 10^30 raw). */
export function nanoQuoteRaw(xno: number, tag: number): string {
  if (!Number.isInteger(tag) || tag < 1 || tag > 999) {
    throw new GatewayError('Nano amount tag out of range');
  }
  const milli = Math.max(1, Math.ceil(Number((xno * 1000).toFixed(6))));
  return (BigInt(milli) * 1000n + BigInt(tag)).toString() + '0'.repeat(24);
}

export function nanoRawToXno(raw: string): string {
  const padded = raw.replace(/^0+/, '').padStart(31, '0');
  const fraction = padded.slice(-30).replace(/0+$/, '');
  return padded.slice(0, -30) + (fraction ? `.${fraction}` : '');
}

/** Everything `fetchStatus` needs travels in the provider reference. */
interface NanoRef {
  address: string;
  raw: string;
  created: number;
  amountMinor: number;
  currency: string;
}
export const encodeNanoRef = (r: NanoRef) =>
  [r.address, r.raw, r.created, r.amountMinor, r.currency].join(':');
export function decodeNanoRef(ref: string): NanoRef {
  const [address, raw, created, amountMinor, currency] = ref.split(':');
  const a = normalizeNanoAddress(address ?? '');
  if (
    !a ||
    !/^\d{1,39}$/.test(raw ?? '') ||
    !/^\d+$/.test(created ?? '') ||
    !/^\d+$/.test(amountMinor ?? '') ||
    !/^[A-Z]{3}$/.test(currency ?? '')
  ) {
    throw new GatewayError('Not a Nano payment reference');
  }
  return {
    address: a,
    raw,
    created: Number(created),
    amountMinor: Number(amountMinor),
    currency,
  };
}

/** Loopback, private, link-local, CGNAT, multicast and unspecified addresses. */
export function isNonPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return isNonPublicAddress(mapped[1]);
    // The URL parser writes ::ffff:127.0.0.1 as ::ffff:7f00:1.
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isNonPublicAddress(
        `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`,
      );
    }
    return (
      x === '::' ||
      x === '::1' ||
      /^f[cd]/.test(x) ||
      /^fe[89ab]/.test(x) ||
      x.startsWith('ff')
    );
  }
  return false;
}

/** Why a node URL may not be used, or null. The server fetches it, so only public https hosts. */
export function nanoRpcUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return 'Use an https:// URL';
  }
  if (url.protocol !== 'https:') return 'Use an https:// URL';
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'localhost' ||
    /\.(localhost|local|internal|lan|home\.arpa)$/.test(host) ||
    isNonPublicAddress(host)
  ) {
    return 'Use a public node: loopback, private and link-local hosts are not allowed';
  }
  return null;
}

async function rpcUrl(ctx: GatewayContext): Promise<string> {
  const url = (ctx.credentials.rpcUrl ?? '').trim();
  if (!url) return NANO_DEFAULT_RPC;
  const problem = nanoRpcUrlProblem(url);
  if (problem) throw new GatewayError(problem, 400);
  // A public name can still point at a private address.
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (!isIP(host)) {
    let addresses: { address: string }[];
    try {
      addresses = await lookup(host, { all: true });
    } catch {
      throw new GatewayError('The Nano node could not be reached');
    }
    if (addresses.some((a) => isNonPublicAddress(a.address))) {
      throw new GatewayError(
        'The Nano node URL resolves to a private address',
        400,
      );
    }
  }
  return url;
}

async function rpc<T>(
  ctx: GatewayContext,
  action: string,
  params: Record<string, unknown>,
): Promise<T> {
  const r = await gatewayFetch<T & { error?: string }>(await rpcUrl(ctx), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...params }),
  });
  if (r && typeof r === 'object' && typeof r.error === 'string') {
    // An address that was never opened has no history yet; its first
    // payments are still receivable.
    if (action === 'account_history' && r.error === 'Account not found') {
      return { history: [] } as T;
    }
    throw new GatewayError(`Nano node: ${r.error}`);
  }
  return r;
}

/**
 * XNO per one unit of `currency`, cross-checked: the fawazahmed0 currency-api
 * (both mirrors) and CoinGecko. At least two must answer and they must agree
 * within NANO_RATE_TOLERANCE, or no quote is made. The highest rate is used,
 * so the restaurant is never charged less XNO than any source says.
 */
export async function nanoRate(currency: string): Promise<number> {
  const c = currency.toLowerCase();
  const rates: number[] = [];
  for (const base of RATE_URLS) {
    try {
      const r = await gatewayFetch<Record<string, Record<string, number>>>(
        `${base}/${c}.min.json`,
        { timeoutMs: 10_000 },
      );
      const rate = Number(r?.[c]?.xno);
      if (Number.isFinite(rate) && rate > 0) rates.push(rate);
    } catch {
      // the other sources still count
    }
  }
  try {
    const r = await gatewayFetch<Record<string, Record<string, number>>>(
      COINGECKO_URL + encodeURIComponent(c),
      { timeoutMs: 10_000 },
    );
    const price = Number(r?.nano?.[c]); // currency units per XNO
    if (Number.isFinite(price) && price > 0) rates.push(1 / price);
  } catch {
    // the other sources still count
  }
  const name = currency.toUpperCase();
  if (rates.length < 2) {
    throw new GatewayError(`Not enough XNO rate sources for ${name} answered`);
  }
  const low = Math.min(...rates);
  const high = Math.max(...rates);
  if (high / low - 1 > NANO_RATE_TOLERANCE) {
    throw new GatewayError(
      `XNO rate sources for ${name} disagree by more than ${NANO_RATE_TOLERANCE * 100}%; try again later`,
    );
  }
  return high;
}

interface BlockInfo {
  amount?: string;
  confirmed?: string;
  subtype?: string;
  local_timestamp?: string;
  contents?: { link_as_account?: string };
}

/** The hash of a confirmed send of exactly `raw` to `address` made at or after `notBefore`, or null. */
export async function findNanoPayment(
  ctx: GatewayContext,
  address: string,
  raw: string,
  notBefore: number,
): Promise<string | null> {
  const candidates = new Set<string>();
  const receivable = await rpc<{
    blocks?: Record<string, { amount?: string }> | '';
  }>(ctx, 'receivable', {
    account: address,
    threshold: raw,
    source: 'true',
    count: '200',
  });
  for (const [hash, info] of Object.entries(receivable.blocks || {})) {
    if (info?.amount === raw) candidates.add(hash.toUpperCase());
  }
  const history = await rpc<{
    history?:
      | { type?: string; subtype?: string; amount?: string; link?: string }[]
      | '';
  }>(ctx, 'account_history', { account: address, count: '200', raw: 'true' });
  for (const e of history.history || []) {
    const type = e.subtype ?? e.type;
    if ((type === 'receive' || type === 'open') && e.amount === raw && e.link) {
      // `link` is the send block this receive pocketed.
      candidates.add(e.link.toUpperCase());
    }
  }
  const hashes = [...candidates].filter((h) => /^[0-9A-F]{64}$/.test(h));
  if (hashes.length === 0) return null;
  const info = await rpc<{ blocks?: Record<string, BlockInfo> }>(
    ctx,
    'blocks_info',
    { hashes, json_block: 'true', include_not_found: 'true' },
  );
  for (const hash of hashes) {
    const b = info.blocks?.[hash];
    if (
      b?.confirmed === 'true' &&
      b.subtype === 'send' &&
      b.amount === raw &&
      normalizeNanoAddress(b.contents?.link_as_account ?? '') === address &&
      Number(b.local_timestamp ?? 0) >= notBefore
    ) {
      return hash;
    }
  }
  return null;
}

export const nanoAdapter: PaymentGatewayAdapter = {
  key: 'nano',
  name: 'Nano (XNO)',
  docsUrl: 'https://docs.nano.org/commands/rpc-protocol/',
  integration:
    'Nano (XNO) paid to your own address: QR with the exact amount, confirmed on a Nano node',
  limitations: [
    'The bill is converted to XNO when the payment is made (fawazahmed0 currency-api, cross-checked with CoinGecko; no quote if they disagree by more than 5%) and the quote expires after 15 minutes.',
    'The guest must send the exact amount shown; a different amount is not matched and has to be settled by hand.',
    'No refunds from OrderRestro: send them from your own Nano wallet.',
    'Test mode reads the same live Nano network; a test payment never marks the order paid.',
  ],
  fields: [
    {
      key: 'address',
      label: 'Nano address',
      secret: false,
      required: true,
      help: 'Your own nano_ address. Payments go straight to it; OrderRestro never holds a key.',
      validate: (v) =>
        normalizeNanoAddress(v)
          ? null
          : 'Enter a Nano address (nano_…, 65 characters)',
    },
    {
      key: 'rpcUrl',
      label: 'Nano node RPC URL',
      secret: false,
      required: false,
      help: `Optional. Used only to read payments. Defaults to ${NANO_DEFAULT_RPC}.`,
      validate: (v) => (!v.trim() ? null : nanoRpcUrlProblem(v)),
    },
  ],

  async testConnection(ctx): Promise<TestOutcome> {
    const address = normalizeNanoAddress(ctx.credentials.address ?? '');
    if (!address) return { ok: false, message: 'Enter a Nano address first.' };
    try {
      const r = await rpc<{ valid?: string }>(ctx, 'validate_account_number', {
        account: address,
      });
      if (r.valid !== '1') {
        return {
          ok: false,
          message: 'The node says this Nano address is not valid (checksum).',
        };
      }
      return {
        ok: true,
        message: 'The Nano node answered and the address is valid.',
      };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  },

  async createPayment(
    ctx,
    i: CreatePaymentInput,
  ): Promise<CreatePaymentResult> {
    const address = normalizeNanoAddress(ctx.credentials.address ?? '');
    if (!address) throw new GatewayError('Nano address is not set', 400);
    const currency = i.currency.toUpperCase();
    const xno = fromMinor(i.amountMinor, currency) * (await nanoRate(currency));
    // The tag tells apart open payments of the same total; the service
    // refuses to let one block settle two payments.
    const raw = nanoQuoteRaw(xno, randomInt(1, 1000));
    return {
      providerRef: encodeNanoRef({
        address,
        raw,
        created: Math.floor(Date.now() / 1000),
        amountMinor: i.amountMinor,
        currency,
      }),
      // The cashier's QR: any Nano wallet opens it with the amount filled in.
      checkoutUrl: `nano:${address}?amount=${raw}`,
    };
  },

  async fetchStatus(ctx, providerRef): Promise<RemoteStatus> {
    const ref = decodeNanoRef(providerRef);
    const hash = await findNanoPayment(
      ctx,
      ref.address,
      ref.raw,
      ref.created - CLOCK_SKEW_SECONDS,
    );
    const expired =
      Math.floor(Date.now() / 1000) > ref.created + NANO_QUOTE_SECONDS;
    return {
      state: hash ? 'PAID' : expired ? 'EXPIRED' : 'PENDING',
      paidMinor: hash ? ref.amountMinor : 0,
      requestedMinor: ref.amountMinor,
      currency: ref.currency,
      providerPaymentId: hash,
    };
  },

  verifyWebhook(): VerifiedWebhook {
    throw new GatewayError(
      'Nano has no webhooks: payments are read from the node',
      400,
    );
  },
};
