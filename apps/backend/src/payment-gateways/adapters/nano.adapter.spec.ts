import {
  decodeNanoRef,
  isNonPublicAddress,
  nanoAdapter,
  nanoRate,
  nanoRpcUrlProblem,
  nanoQuoteRaw,
  nanoRawToXno,
  normalizeNanoAddress,
} from './nano.adapter';

const SHOP =
  'nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3';
const OTHER =
  'nano_1111111111111111111111111111111111111111111111111111hifc8npp';
const HASH = '991CF190094C00F0B68E2E5F75F6BEE95A2E0BD93CEAA4A6734DB9F19B728948';
const ctx = { mode: 'LIVE' as const, credentials: { address: SHOP } };
const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body)));

type Node = (action: string) => unknown;
function node(answer: Node) {
  return jest
    .spyOn(global, 'fetch')
    .mockImplementation((url, init) =>
      (url as string).includes('/currencies/')
        ? json({ usd: { xno: 4.7 } })
        : json(
            answer(
              (JSON.parse(init?.body as string) as { action: string }).action,
            ),
          ),
    );
}
afterEach(() => jest.restoreAllMocks());

async function quote() {
  node(() => ({}));
  const r = await nanoAdapter.createPayment(ctx, {
    amountMinor: 1050,
    currency: 'usd',
    reference: 'gp1',
    description: 'Cafe - order 7',
    returnUrl: 'https://x/pay/return',
    notifyUrl: 'https://x/hook',
  });
  jest.restoreAllMocks();
  return r;
}

describe('Nano amounts', () => {
  it('rounds up to 0.001 XNO and adds the tag in millionths', () => {
    expect(nanoQuoteRaw(1.2345674, 42)).toBe('1235042' + '0'.repeat(24));
    expect(nanoRawToXno(nanoQuoteRaw(28.5, 100))).toBe('28.5001');
    expect(nanoRawToXno(nanoQuoteRaw(0, 1))).toBe('0.001001');
    expect(nanoRawToXno(nanoQuoteRaw(0.1 + 0.2, 1))).toBe('0.300001');
    expect(() => nanoQuoteRaw(1, 1000)).toThrow();
  });
  it('accepts nano_ and xrb_ addresses and refuses anything else', () => {
    expect(normalizeNanoAddress('xrb_' + SHOP.slice(5))).toBe(SHOP);
    expect(normalizeNanoAddress('nano_123')).toBeNull();
    expect(nanoAdapter.fields[0].validate!(SHOP, 'LIVE')).toBeNull();
    expect(nanoAdapter.fields[0].validate!('0x12', 'LIVE')).not.toBeNull();
  });
});

describe('Nano adapter', () => {
  it('quotes the bill in XNO as a nano: URI with the exact raw amount', async () => {
    const r = await quote();
    const ref = decodeNanoRef(r.providerRef);
    expect(r.checkoutUrl).toBe(`nano:${SHOP}?amount=${ref.raw}`);
    expect(nanoRawToXno(ref.raw)).toMatch(/^49\.35\d{0,4}$/);
    expect(ref).toMatchObject({ amountMinor: 1050, currency: 'USD' });
  });

  it('is pending while an unopened address has received nothing', async () => {
    const r = await quote();
    node((a) =>
      a === 'receivable' ? { blocks: '' } : { error: 'Account not found' },
    );
    await expect(
      nanoAdapter.fetchStatus(ctx, r.providerRef),
    ).resolves.toMatchObject({ state: 'PENDING', paidMinor: 0 });
  });

  describe('matches only a confirmed send of exactly the amount', () => {
    const now = () => String(Math.floor(Date.now() / 1000));
    const check = async (over: Record<string, unknown>, received = false) => {
      const r = await quote();
      const { raw } = decodeNanoRef(r.providerRef);
      node((a) =>
        a === 'receivable'
          ? { blocks: received ? '' : { [HASH]: { amount: raw } } }
          : a === 'account_history'
            ? {
                history: received
                  ? [{ type: 'receive', amount: raw, link: HASH }]
                  : [],
              }
            : {
                blocks: {
                  [HASH]: {
                    amount: raw,
                    confirmed: 'true',
                    subtype: 'send',
                    local_timestamp: now(),
                    contents: { link_as_account: SHOP },
                    ...over,
                  },
                },
              },
      );
      return nanoAdapter.fetchStatus(ctx, r.providerRef);
    };
    it('waiting to be received', async () => {
      await expect(check({})).resolves.toMatchObject({
        state: 'PAID',
        paidMinor: 1050,
        requestedMinor: 1050,
        currency: 'USD',
        providerPaymentId: HASH,
      });
    });
    it('already received by the wallet', async () => {
      await expect(check({}, true)).resolves.toMatchObject({ state: 'PAID' });
    });
    it.each([
      ['unconfirmed', { confirmed: 'false' }],
      ['a different amount', { amount: '1' }],
      ['sent before the quote', { local_timestamp: '1000' }],
      ['sent to another address', { contents: { link_as_account: OTHER } }],
      ['not a send', { subtype: 'receive' }],
    ])('and refuses one %s', async (_name, over) => {
      await expect(check(over)).resolves.toMatchObject({ state: 'PENDING' });
    });
  });

  it('expires an unpaid quote after 15 minutes', async () => {
    const r = await quote();
    const old = r.providerRef.replace(
      /:(\d+):(\d+):USD$/,
      (_m, _c, a: string) =>
        `:${Math.floor(Date.now() / 1000) - 3600}:${a}:USD`,
    );
    node((a) => (a === 'receivable' ? { blocks: '' } : { history: [] }));
    await expect(nanoAdapter.fetchStatus(ctx, old)).resolves.toMatchObject({
      state: 'EXPIRED',
    });
  });

  it('reports a node error as unknown, never as a failed payment', async () => {
    const r = await quote();
    node(() => ({ error: 'Unable to parse JSON' }));
    await expect(nanoAdapter.fetchStatus(ctx, r.providerRef)).rejects.toThrow(
      'Nano node',
    );
  });

  it('has no webhook and refuses a reference it did not make', () => {
    expect(() => nanoAdapter.verifyWebhook(ctx, {}, '{}')).toThrow();
    expect(() => decodeNanoRef('ps-1')).toThrow();
  });
});

describe('Nano rate', () => {
  const feeds = (mirror: number | null, gecko: number | null) =>
    jest.spyOn(global, 'fetch').mockImplementation((url) => {
      const u = url as string;
      if (u.includes('coingecko')) {
        return gecko === null
          ? Promise.reject(new Error('down'))
          : json({ nano: { usd: gecko } });
      }
      return mirror === null
        ? Promise.reject(new Error('down'))
        : json({ usd: { xno: mirror } });
    });

  it('uses the highest rate when the sources agree', async () => {
    feeds(4.7, 1 / 4.8);
    await expect(nanoRate('usd')).resolves.toBeCloseTo(4.8, 6);
  });
  it('accepts the two mirrors when CoinGecko does not answer', async () => {
    feeds(4.7, null);
    await expect(nanoRate('usd')).resolves.toBe(4.7);
  });
  it('refuses to quote when the sources disagree by more than 5%', async () => {
    feeds(4.7, 1 / 5.5);
    await expect(nanoRate('usd')).rejects.toThrow('disagree');
  });
  it('refuses to quote on a single source', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockImplementation((url) =>
        (url as string).includes('pages.dev')
          ? json({ usd: { xno: 4.7 } })
          : Promise.reject(new Error('down')),
      );
    await expect(nanoRate('usd')).rejects.toThrow('Not enough');
  });
});

describe('Nano node URL', () => {
  it.each([
    'http://rainstorm.city/api',
    'https://localhost/api',
    'https://node.localhost/',
    'https://127.0.0.1/',
    'https://10.0.0.5/',
    'https://172.16.1.1/',
    'https://192.168.1.10:7076/',
    'https://169.254.169.254/latest',
    'https://100.64.0.1/',
    'https://0.0.0.0/',
    'https://[::1]/',
    'https://[fd00::1]/',
    'https://[fe80::1]/',
    'https://[::ffff:127.0.0.1]/',
    'not a url',
  ])('refuses %s', (url) => {
    expect(nanoRpcUrlProblem(url)).not.toBeNull();
    expect(nanoAdapter.fields[1].validate!(url, 'LIVE')).not.toBeNull();
  });
  it('accepts a public https node and an empty value', () => {
    expect(nanoRpcUrlProblem('https://rainstorm.city/api')).toBeNull();
    expect(nanoRpcUrlProblem('https://8.8.8.8/')).toBeNull();
    expect(nanoAdapter.fields[1].validate!('', 'LIVE')).toBeNull();
  });
  it('classifies addresses', () => {
    expect(isNonPublicAddress('127.0.0.1')).toBe(true);
    expect(isNonPublicAddress('::ffff:7f00:1')).toBe(true);
    expect(isNonPublicAddress('1.1.1.1')).toBe(false);
    expect(isNonPublicAddress('2606:4700::1111')).toBe(false);
  });
  it('never calls a private node', async () => {
    const r = await quote();
    const fetch = jest.spyOn(global, 'fetch');
    await expect(
      nanoAdapter.fetchStatus(
        {
          ...ctx,
          credentials: { address: SHOP, rpcUrl: 'https://127.0.0.1/' },
        },
        r.providerRef,
      ),
    ).rejects.toThrow('public node');
    expect(fetch).not.toHaveBeenCalled();
  });
});
