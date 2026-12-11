import { supabase } from '../../integrations/supabase/client';
import { AcmeDrinkSummary, fetchAcmeDrinksByOrder, firstName, merchantProductsAmount } from './acmeDrinksService';
import { gatewayKeyFromBreakdown, paymentGatewayLabel, paymentReference } from '../payments/paymentGateway';

/**
 * Pedidos que entraron y todavía no atendió nadie.
 *
 * El aviso al local se construye sobre este estado, no sobre un evento: así no
 * se puede perder. Si el navegador se cierra, si se recarga la página o si el
 * turno lo toma otra persona, el pedido sigue en `placed` y el aviso vuelve a
 * aparecer solo.
 */

/** Un pedido entra aquí desde que se crea hasta que el local lo confirma. */
const ESTADO_SIN_ATENDER = 'placed';

export interface IncomingOrder {
  id: string;
  order_code: number | null;
  /** Solo productos: lo que le corresponde al local, sin delivery ni cargos de ACME. */
  subtotal: number;
  payment_status: string;
  created_at: string;
  recipient_name: string | null;
  items_count: number;
  items_preview: string;
  /** Por dónde pagó: "Yape por Culqi", "Izipay", "Yape directo (al número de ACME)"... */
  gateway_label: string | null;
  /** Código para buscar el pago en el panel de esa pasarela. */
  payment_reference: string | null;
}

interface OrderRow {
  id: string;
  order_code: number | null;
  subtotal: number | string | null;
  payment_status: string | null;
  created_at: string;
  payment_processing_provider?: string | null;
  gateway?: { key?: string | null } | null;
  delivery: { recipient_name: string | null } | null;
  items: { id: string; product_name_snapshot: string | null; quantity: number | null }[] | null;
}

interface PaymentInfo {
  provider: string | null;
  reference: string | null;
}

function mapOrder(row: OrderRow, drinks?: AcmeDrinkSummary, payment?: PaymentInfo): IncomingOrder {
  // Las bebidas ACME no son del local: no las prepara ni se las pagan.
  const items = (row.items ?? []).filter((item) => !drinks?.itemIds.has(String(item.id)));
  return {
    id: row.id,
    order_code: row.order_code,
    subtotal: merchantProductsAmount(Number(row.subtotal ?? 0), drinks),
    payment_status: row.payment_status ?? 'pending',
    created_at: row.created_at,
    // El local solo ve el primer nombre del cliente.
    recipient_name: row.delivery?.recipient_name ? firstName(row.delivery.recipient_name) : null,
    items_count: items.reduce((n, i) => n + (Number(i.quantity) || 0), 0),
    items_preview: items
      .map((i) => `${i.quantity ?? 1}× ${i.product_name_snapshot ?? 'Producto'}`)
      .join(', '),
    gateway_label: paymentGatewayLabel({
      provider: payment?.provider,
      gatewayKey: gatewayKeyFromBreakdown({ gateway: row.gateway }),
      orderProvider: row.payment_processing_provider,
    }),
    payment_reference: payment?.reference ?? null,
  };
}

/**
 * Pasarela y código de referencia del último pago de cada pedido.
 * Es un extra del aviso: si no se puede leer, el aviso sale igual sin esos datos.
 */
const PAGADO = new Set(['paid', 'captured']);

async function fetchPaymentInfo(orderIds: string[]): Promise<Map<string, PaymentInfo>> {
  const result = new Map<string, PaymentInfo>();
  if (orderIds.length === 0) return result;
  try {
    const { data: payments, error } = await supabase
      .from('payments')
      .select('id, order_id, provider, status, external_reference, requested_at')
      .in('order_id', orderIds)
      .order('requested_at', { ascending: false });
    if (error || !payments) return result;

    // Por pedido manda el pago que quedó pagado; si ninguno, el más reciente.
    const elegido = new Map<string, any>();
    for (const p of payments as any[]) {
      const actual = elegido.get(p.order_id);
      if (!actual || (!PAGADO.has(actual.status) && PAGADO.has(p.status))) elegido.set(p.order_id, p);
    }
    const paymentIds = [...elegido.values()].map((p) => p.id);
    const txByPayment = new Map<string, any[]>();
    if (paymentIds.length > 0) {
      const { data: txs } = await supabase
        .from('payment_transactions')
        .select('payment_id, provider_transaction_id, response_json, transaction_type, created_at')
        .in('payment_id', paymentIds)
        .order('created_at', { ascending: false });
      for (const tx of (txs ?? []) as any[]) {
        const list = txByPayment.get(tx.payment_id) ?? [];
        list.push(tx);
        txByPayment.set(tx.payment_id, list);
      }
    }
    for (const [orderId, p] of elegido) {
      result.set(orderId, {
        provider: p.provider ?? null,
        reference: paymentReference({ externalReference: p.external_reference, transactions: txByPayment.get(p.id) }),
      });
    }
  } catch {
    // Sin datos de pago el aviso sigue funcionando.
  }
  return result;
}

export const incomingOrdersService = {
  /**
   * Pedidos sin atender de una sucursal, o de todas las del comercio cuando se
   * entra con alcance de negocio.
   */
  list: async (params: { branchId?: string | null; merchantId?: string | null }) => {
    const { branchId, merchantId } = params;
    if (!branchId && !merchantId) return { data: [] as IncomingOrder[], error: null };

    let query = supabase
      .from('orders')
      .select(
        `id, order_code, subtotal, payment_status, created_at, payment_processing_provider,
         gateway:pricing_breakdown->gateway,
         delivery:order_delivery_details ( recipient_name ),
         items:order_items ( id, product_name_snapshot, quantity )`
      )
      .eq('status', ESTADO_SIN_ATENDER)
      .order('created_at', { ascending: true });

    query = branchId ? query.eq('branch_id', branchId) : query.eq('merchant_id', merchantId!);

    const { data, error } = await query;
    if (error) return { data: [] as IncomingOrder[], error };
    const rows = data as unknown as OrderRow[];
    const ids = rows.map((row) => row.id);
    const [drinksByOrder, paymentsByOrder] = await Promise.all([fetchAcmeDrinksByOrder(ids), fetchPaymentInfo(ids)]);
    return {
      data: rows.map((row) => mapOrder(row, drinksByOrder.get(row.id), paymentsByOrder.get(row.id))),
      error: null,
    };
  },

  /** El local acepta el pedido y empieza a prepararlo. */
  accept: async (orderId: string) => {
    const { error } = await supabase
      .from('orders')
      .update({ status: 'confirmed', accepted_at: new Date().toISOString() })
      .eq('id', orderId);
    if (error) return { error };

    // El historial es informativo: si falla no se deshace la aceptación, que es
    // lo que de verdad le importa al local.
    await supabase.from('order_status_history').insert({
      order_id: orderId,
      from_status: ESTADO_SIN_ATENDER,
      to_status: 'confirmed',
      actor_type: 'merchant',
      note: 'Aceptado desde el aviso de pedido nuevo',
    });

    return { error: null };
  },
};
