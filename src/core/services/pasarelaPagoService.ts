import { supabase } from '../../integrations/supabase/client';

/**
 * Con qué se pagó un pedido: la billetera o tarjeta que eligió el cliente y la
 * pasarela que cobró. Lo guarda la base en orders.pago_metodo y
 * orders.pago_pasarela (migración 202612110002).
 */
export interface PagoDelPedido {
  pasarela: string | null;
  metodo: string | null;
}

const PASARELAS: Record<string, string> = {
  izipay: 'Izipay',
  izipay_sdk: 'Izipay',
  culqi: 'Culqi',
};

const METODOS: Record<string, string> = {
  card: 'Tarjeta',
  yape: 'Yape',
  yape_directo: 'Yape',
  plin: 'Plin',
};

/** "Yape · Izipay", "Tarjeta · Culqi", "Yape directo"... o null si no se sabe. */
export function etiquetaPago(pago: PagoDelPedido | null | undefined): string | null {
  if (!pago) return null;
  const pasarela = (pago.pasarela ?? '').toLowerCase();
  const metodo = (pago.metodo ?? '').toLowerCase();
  // Yape directo no pasa por pasarela: el cliente le yapea a ACME.
  if (pasarela === 'yape_propio' || pasarela === 'yape') return 'Yape directo';
  const billetera = METODOS[metodo] ?? null;
  const nombrePasarela = PASARELAS[pasarela] ?? (pasarela ? pasarela.replace(/_/g, ' ') : null);
  if (billetera && nombrePasarela) return `${billetera} · ${nombrePasarela}`;
  return billetera ?? nombrePasarela;
}

/**
 * Lee la pasarela de varios pedidos. Va en una consulta aparte y tolera que las
 * columnas no existan todavía (si no se corrió la migración, no se muestra nada
 * y el resto de la pantalla sigue igual).
 */
export async function pagosDePedidos(ids: string[]): Promise<Map<string, PagoDelPedido>> {
  const mapa = new Map<string, PagoDelPedido>();
  if (ids.length === 0) return mapa;
  try {
    const { data, error } = await supabase
      .from('orders')
      .select('id, pago_pasarela, pago_metodo')
      .in('id', ids);
    if (error || !data) return mapa;
    for (const fila of data as unknown as Array<{ id: string; pago_pasarela: string | null; pago_metodo: string | null }>) {
      mapa.set(String(fila.id), { pasarela: fila.pago_pasarela, metodo: fila.pago_metodo });
    }
  } catch {
    // Sin columnas o sin red: simplemente no se muestra.
  }
  return mapa;
}
