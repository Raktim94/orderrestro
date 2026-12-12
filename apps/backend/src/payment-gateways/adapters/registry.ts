import type { PaymentGatewayAdapter } from './adapter';
import { cashfreeAdapter } from './cashfree.adapter';
import { mercadoPagoAdapter } from './mercadopago.adapter';
import { iyzicoAdapter } from './iyzico.adapter';
import { midtransAdapter } from './midtrans.adapter';
import { mollieAdapter } from './mollie.adapter';
import { moyasarAdapter } from './moyasar.adapter';
import { openPixAdapter } from './openpix.adapter';
import { razorpayAdapter } from './razorpay.adapter';
import { stripeAdapter } from './stripe.adapter';

// Add an adapter here and name it in catalog-data.ts. Nothing else changes.
const ADAPTERS: PaymentGatewayAdapter[] = [
  razorpayAdapter,
  stripeAdapter,
  cashfreeAdapter,
  mercadoPagoAdapter,
  openPixAdapter,
  mollieAdapter,
  moyasarAdapter,
  iyzicoAdapter,
  midtransAdapter,
];
const BY_KEY = new Map(ADAPTERS.map((a) => [a.key, a]));

export const getAdapter = (key: string | null | undefined) =>
  key ? (BY_KEY.get(key) ?? null) : null;
export const listAdapters = () => ADAPTERS;
