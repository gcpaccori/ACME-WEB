import { ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPageFrame, SectionCard, StatusPill } from '../../../../components/admin/AdminScaffold';
import { AdminTabs } from '../../../../components/admin/AdminTabs';
import { CheckboxField, FieldGroup, SelectField } from '../../../../components/admin/AdminFields';
import { SectionSkeleton } from '../../../../components/shared/Skeleton';
import { AppRoutes } from '../../../../core/constants/routes';
import {
  adminPricingService,
  BranchOption,
  ClientGroup,
  GatewayKey,
  GatewayMode,
  MerchantRule,
  PricingConfig,
  PricingConfigResponse,
  PricingVersion,
  SimResponse,
  SimResult,
} from '../../../../core/services/adminPricingService';
import { MAX_CART_BRANCHES } from '../../../public/store/PublicStoreContext';
import { PortalContext } from '../../../auth/session/PortalContext';
import { PricingMap, colorDePrecio } from './PricingMap';
import './PricingAdminPage.css';

type Pestana = 'resumen' | 'acme' | 'envio' | 'pagos' | 'cliente' | 'probar' | 'historial';

const GRUPOS: { value: ClientGroup; label: string }[] = [
  { value: 'producto', label: 'Producto' },
  { value: 'envio', label: 'Envío' },
  { value: 'comision', label: 'Comisión' },
];

const PASARELAS: { key: GatewayKey; titulo: string; corto: string }[] = [
  { key: 'yape_directo', titulo: 'Yape directo', corto: 'Yape directo' },
  { key: 'izipay', titulo: 'Tarjeta por Izipay', corto: 'Izipay' },
  { key: 'culqi_yape', titulo: 'Yape por Culqi', corto: 'Yape Culqi' },
  { key: 'culqi_card', titulo: 'Tarjeta por Culqi', corto: 'Tarjeta Culqi' },
];

const MODOS_PASARELA: { value: GatewayMode; label: string }[] = [
  { value: 'cost', label: 'Cobrar al cliente lo que cobra la pasarela (exacto)' },
  { value: 'percent', label: 'Cobrar un porcentaje propio del total' },
  { value: 'absorb', label: 'ACME lo paga (el cliente no ve comisión)' },
];

const soles = (n: number) => `S/ ${(Math.round(n * 100) / 100).toFixed(2)}`;
const clonar = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Campo de porcentaje: se escribe 12 y se guarda 0.12. */
function Porcentaje({ value, onChange, max = 100, step = 0.1 }: { value: number; onChange: (v: number) => void; max?: number; step?: number }) {
  const [texto, setTexto] = useState(String(r2(value * 100)));
  useEffect(() => {
    if (Math.abs(parseFloat(texto || '0') / 100 - value) > 1e-9) setTexto(String(r2(value * 100)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="cobros-input cobros-input--sufijo">
      <input
        type="number"
        min={0}
        max={max}
        step={step}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value);
          const n = parseFloat(e.target.value);
          onChange(Number.isFinite(n) ? Math.max(0, n) / 100 : 0);
        }}
      />
      <span>%</span>
    </div>
  );
}

function Soles({ value, onChange, step = 0.1 }: { value: number; onChange: (v: number) => void; step?: number }) {
  const [texto, setTexto] = useState(String(value));
  useEffect(() => {
    if (Math.abs(parseFloat(texto || '0') - value) > 1e-9) setTexto(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="cobros-input cobros-input--prefijo">
      <span>S/</span>
      <input
        type="number"
        min={0}
        step={step}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value);
          const n = parseFloat(e.target.value);
          onChange(Number.isFinite(n) ? Math.max(0, n) : 0);
        }}
      />
    </div>
  );
}

function Numero({ value, onChange, step = 1, sufijo }: { value: number; onChange: (v: number) => void; step?: number; sufijo?: string }) {
  return (
    <div className={`cobros-input${sufijo ? ' cobros-input--sufijo' : ''}`}>
      <input type="number" min={0} step={step} value={value} onChange={(e) => onChange(Math.max(0, parseFloat(e.target.value) || 0))} />
      {sufijo ? <span>{sufijo}</span> : null}
    </div>
  );
}

/** Como FieldGroup, pero sin <label>: para varios controles juntos (un label dentro de otro marca el primero al hacer clic). */
function Bloque({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div style={{ display: 'grid', gap: '8px' }}>
      <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--acme-text)' }}>{label}</span>
      {children}
      {hint ? <span style={{ fontSize: '12px', color: 'var(--acme-text-muted)' }}>{hint}</span> : null}
    </div>
  );
}

function Fila({ children }: { children: ReactNode }) {
  return <div className="cobros-fila">{children}</div>;
}

function Nota({ children }: { children: ReactNode }) {
  return <p className="cobros-nota">{children}</p>;
}

/* ——— Simulador ——————————————————————————————————————— */

interface ItemSim {
  price: number;
  quantity: number;
  merchant_id: string;
  exempt: boolean;
}

function TarjetaResultado({ r }: { r: SimResult }) {
  if (r.error) {
    return (
      <div className="cobros-resultado cobros-resultado--error">
        <h3>{r.label}</h3>
        <p>{r.error}</p>
      </div>
    );
  }
  return (
    <div className="cobros-resultado">
      <h3>{r.label}</h3>
      <div className="cobros-cliente">
        <span className="cobros-etiqueta">Lo que ve el cliente</span>
        {r.client_groups.map((g) => (
          <div key={g.key} className="cobros-linea">
            <span>
              {g.label}
              {r.client_group_details[g.key]?.length > 1 ? <em> · {r.client_group_details[g.key].join(' + ')}</em> : null}
            </span>
            <strong>{soles(g.amount)}</strong>
          </div>
        ))}
        {r.tip > 0 ? (
          <div className="cobros-linea">
            <span>Propina</span>
            <strong>{soles(r.tip)}</strong>
          </div>
        ) : null}
        <div className="cobros-linea cobros-linea--total">
          <span>Total</span>
          <strong>{soles(r.total)}</strong>
        </div>
      </div>
      <details className="cobros-interno" open>
        <summary>Desglose interno (solo gerente)</summary>
        {r.concepts
          .filter((c) => c.amount > 0)
          .map((c) => (
            <div key={c.key} className="cobros-linea cobros-linea--chica">
              <span>
                {c.label}
                <em> → {c.to}</em>
              </span>
              <span>{soles(c.amount)}</span>
            </div>
          ))}
        <span className="cobros-etiqueta" style={{ marginTop: 10 }}>
          Quién recibe qué
        </span>
        {r.payout
          .filter((p) => p.amount !== 0)
          .map((p) => (
            <div key={p.to} className={`cobros-linea cobros-linea--chica${p.to.startsWith('ACME') ? ' cobros-linea--acme' : ''}`}>
              <span>{p.to}</span>
              <strong>{soles(p.amount)}</strong>
            </div>
          ))}
        <Nota>
          Comisión cobrada {soles(r.gateway_fee)} · la pasarela descuenta {soles(r.gateway_cost)} · a ACME le {r.acme_gateway_margin >= 0 ? 'queda' : 'cuesta'}{' '}
          {soles(Math.abs(r.acme_gateway_margin))}.
        </Nota>
      </details>
    </div>
  );
}

function Simulador({
  draft,
  coverage,
  branches,
}: {
  draft: PricingConfig;
  coverage: { lat: number; lng: number }[];
  branches: BranchOption[];
}) {
  const [items, setItems] = useState<ItemSim[]>([{ price: 8, quantity: 1, merchant_id: '', exempt: false }]);
  const [modoEnvio, setModoEnvio] = useState<'manual' | 'mapa' | 'pickup'>('manual');
  const [envio, setEnvio] = useState(7);
  const [branchId, setBranchId] = useState('');
  const [destino, setDestino] = useState<{ lat: number; lng: number } | null>(null);
  const [locales, setLocales] = useState(1);
  const [propina, setPropina] = useState(0);
  const [express, setExpress] = useState(false);
  const [res, setRes] = useState<SimResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const branch = branches.find((b) => b.id === branchId);
  const origen = branch && branch.lat != null && branch.lng != null ? { lat: branch.lat, lng: branch.lng } : null;
  const negocios = useMemo(() => {
    const m = new Map<string, string>();
    branches.forEach((b) => m.set(b.merchant_id, b.merchant_name));
    return [...m.entries()].map(([value, label]) => ({ value, label }));
  }, [branches]);

  useEffect(() => {
    if (modoEnvio === 'mapa' && !destino) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setCargando(true);
      adminPricingService
        .simulate(
          {
            config: draft,
            items: items.map((i) => ({ ...i, merchant_id: i.merchant_id || (branch?.merchant_id ?? null) })),
            delivery_fee: modoEnvio === 'manual' ? envio : null,
            origin: modoEnvio === 'mapa' ? origen : null,
            destination: modoEnvio === 'mapa' ? destino : null,
            branch_count: locales,
            tip: propina,
            fulfillment_type: modoEnvio === 'pickup' ? 'pickup' : 'delivery',
            service_type: express ? 'express' : 'normal',
          },
          ctrl.signal,
        )
        .then((r) => {
          setRes(r);
          setError(null);
        })
        .catch((e: Error) => {
          if (e.name !== 'AbortError') setError(e.message);
        })
        .finally(() => setCargando(false));
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [draft, items, modoEnvio, envio, origen?.lat, origen?.lng, destino, locales, propina, express, branch?.merchant_id]);

  const cambiarItem = (i: number, cambio: Partial<ItemSim>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...cambio } : x)));

  return (
    <div className="cobros-sim">
      <SectionCard title="Pedido de prueba" description="Simula con los cambios que tienes en pantalla, aunque todavía no los guardes.">
        <div className="cobros-tabla">
          <div className="cobros-tabla__cab">
            <span>Precio del local</span>
            <span>Cantidad</span>
            <span>Negocio</span>
            <span>Exenta de tarifa</span>
            <span />
          </div>
          {items.map((it, i) => (
            <div key={i} className="cobros-tabla__fila">
              <Soles value={it.price} onChange={(v) => cambiarItem(i, { price: v })} />
              <Numero value={it.quantity} onChange={(v) => cambiarItem(i, { quantity: Math.max(1, v) })} />
              <SelectField
                value={it.merchant_id}
                onChange={(e) => cambiarItem(i, { merchant_id: e.target.value })}
                options={[{ value: '', label: branch ? `${branch.merchant_name} (del local)` : 'Cualquiera' }, ...negocios]}
              />
              <CheckboxField label="Bebidas ACME" checked={it.exempt} onChange={(e) => cambiarItem(i, { exempt: e.target.checked })} />
              <button type="button" className="btn btn--ghost" disabled={items.length === 1} onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>
                Quitar
              </button>
            </div>
          ))}
        </div>
        <div>
          <button type="button" className="btn btn--secondary" onClick={() => setItems((xs) => [...xs, { price: 10, quantity: 1, merchant_id: '', exempt: false }])}>
            Añadir producto
          </button>
        </div>
        <Fila>
          <FieldGroup label="Envío">
            <SelectField
              value={modoEnvio}
              onChange={(e) => setModoEnvio(e.target.value as typeof modoEnvio)}
              options={[
                { value: 'manual', label: 'Escribir el monto' },
                { value: 'mapa', label: 'Calcular en el mapa' },
                { value: 'pickup', label: 'Recojo en tienda' },
              ]}
            />
          </FieldGroup>
          {modoEnvio === 'manual' ? (
            <FieldGroup label="Monto del envío">
              <Soles value={envio} onChange={setEnvio} step={0.5} />
            </FieldGroup>
          ) : null}
          {modoEnvio === 'mapa' ? (
            <FieldGroup label="Local de origen">
              <SelectField
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                options={[{ value: '', label: 'Elige un local' }, ...branches.map((b) => ({ value: b.id, label: `${b.merchant_name} · ${b.name}` }))]}
              />
            </FieldGroup>
          ) : null}
          <FieldGroup label="Locales en el pedido" hint="2 o más suman el recargo por locales.">
            <Numero value={locales} onChange={(v) => setLocales(Math.max(1, Math.round(v)))} />
          </FieldGroup>
          <FieldGroup label="Propina">
            <Soles value={propina} onChange={setPropina} step={0.5} />
          </FieldGroup>
          <Bloque label="Servicio">
            <CheckboxField label="Express" checked={express} onChange={(e) => setExpress(e.target.checked)} />
          </Bloque>
        </Fila>
        {modoEnvio === 'mapa' ? (
          <>
            <Nota>Toca el mapa donde está el cliente. Los números son el precio de envío de cada punto que diste.</Nota>
            <PricingMap
              points={draft.delivery.sector_pricing.points}
              coverage={coverage}
              origin={origen}
              destination={destino}
              onMapClick={setDestino}
              height={380}
            />
          </>
        ) : null}
        {res?.delivery?.source === 'map' ? (
          <div className="cobros-envio-detalle">
            <StatusPill label={res.delivery.coverage ?? 'Cobertura'} tone={res.delivery.coverage?.includes('Fuera') ? 'warning' : 'success'} />
            <span>
              {res.delivery.zone_label} · {res.delivery.distance_km?.toFixed(2)} km · envío {soles(res.delivery.fee ?? 0)}
            </span>
            <em>{res.delivery.detail}</em>
          </div>
        ) : null}
      </SectionCard>

      {error ? <div className="account-alert account-alert--error">{error}</div> : null}
      {modoEnvio === 'mapa' && !destino ? <Nota>Marca el destino en el mapa para ver el precio.</Nota> : null}
      <div className={`cobros-resultados${cargando ? ' cobros-resultados--cargando' : ''}`}>
        {res?.results.map((r) => <TarjetaResultado key={r.method} r={r} />)}
      </div>
    </div>
  );
}

/* ——— Página ————————————————————————————————————————— */

function mostrarValor(v: unknown, path: string): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  const esTasa = /(^|\.)(rate|rates)$/.test(path);
  if (typeof v === 'number') return esTasa && v <= 1 ? `${r2(v * 100)}%` : String(v);
  if (Array.isArray(v)) {
    if (v.every((t) => t && typeof t === 'object' && 'rate' in (t as object) && 'up_to' in (t as object))) {
      return (v as { up_to: number | null; rate: number }[])
        .map((t) => `${t.up_to == null ? 'resto' : `hasta S/ ${t.up_to}`}: ${r2(t.rate * 100)}%`)
        .join(', ');
    }
    if (v.every((x) => typeof x === 'number')) return (v as number[]).map((x) => (esTasa && x <= 1 ? `${r2(x * 100)}%` : x)).join(', ');
    if (v.every((x) => typeof x === 'string')) return (v as string[]).join(', ') || '—';
    return `${v.length} elementos`;
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function Historial({ sucio, onRestaurado }: { sucio: boolean; onRestaurado: (version: number) => Promise<void> }) {
  const [items, setItems] = useState<PricingVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [volviendo, setVolviendo] = useState<number | null>(null);

  const cargar = useCallback(() => {
    adminPricingService
      .fetchHistory()
      .then((r) => setItems(r.items))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => cargar(), [cargar]);

  const volver = async (v: PricingVersion) => {
    const aviso = sucio ? '\n\nOjo: tienes cambios sin guardar en las otras pestañas y se van a perder.' : '';
    if (!window.confirm(`¿Volver a cobrar como en la versión ${v.version}? Se guarda como una versión nueva.${aviso}`)) return;
    setVolviendo(v.version);
    try {
      const r = await adminPricingService.restoreVersion(v.version);
      await onRestaurado(r.version_id);
      cargar();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setVolviendo(null);
    }
  };

  return (
    <SectionCard
      title="Historial de cambios"
      description="Cada vez que se guarda queda una versión con quién, cuándo, por qué y qué cambió. Cada pedido guarda con qué versión se cobró y cuánto le tocó a cada quien, así los números siempre cuadran aunque la tarifa cambie después."
    >
      {error ? <div className="account-alert account-alert--error">{error}</div> : null}
      {!items && !error ? <SectionSkeleton /> : null}
      {items && items.length === 0 ? (
        <Nota>Todavía no hay versiones guardadas. Se está cobrando con los valores de siempre; la primera vez que guardes aparece aquí la versión 1.</Nota>
      ) : null}
      <div className="cobros-historial">
        {(items ?? []).map((v) => (
          <article key={v.id} className={`cobros-version${v.is_current ? ' cobros-version--actual' : ''}`}>
            <header>
              <strong>Versión {v.version}</strong>
              {v.is_current ? <StatusPill label="Se cobra con esta" tone="success" /> : null}
              <span className="cobros-tenue">
                {new Date(v.created_at).toLocaleString('es-PE')}
                {v.updated_by_name ? ` · ${v.updated_by_name}` : ''}
              </span>
              {!v.is_current ? (
                <button type="button" className="btn btn--ghost" disabled={volviendo !== null} onClick={() => void volver(v)}>
                  {volviendo === v.version ? 'Volviendo…' : 'Volver a esta versión'}
                </button>
              ) : null}
            </header>
            {v.note ? <p className="cobros-version__nota">“{v.note}”</p> : null}
            {v.changes?.length ? (
              <ul className="cobros-cambios">
                {v.changes.map((c) => (
                  <li key={c.path}>
                    <span>{c.label}</span>
                    <em>
                      {mostrarValor(c.before, c.path)} → <b>{mostrarValor(c.after, c.path)}</b>
                    </em>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cobros-tenue">Sin cambios respecto a la anterior.</p>
            )}
            <div className="cobros-cuadre">
              <div className="cobros-linea cobros-linea--chica">
                <span>Pedidos cobrados con esta versión</span>
                <span>
                  {v.stats.paid_orders} de {v.stats.orders}
                </span>
              </div>
              <div className="cobros-linea cobros-linea--chica">
                <span>Total cobrado (pagados o entregados)</span>
                <span>{soles(v.stats.paid_total)}</span>
              </div>
              {Object.entries(v.stats.payout).map(([quien, monto]) => (
                <div key={quien} className="cobros-linea cobros-linea--chica">
                  <span className="cobros-tenue">{quien}</span>
                  <span>{soles(monto)}</span>
                </div>
              ))}
            </div>
          </article>
        ))}
      </div>
      {items && items.length ? (
        <Nota>Los pedidos de antes de que existiera el historial no tienen versión y no aparecen aquí. No cuentan los cancelados ni los devueltos.</Nota>
      ) : null}
    </SectionCard>
  );
}

/* ——— Qué parte de la configuración toca cada pestaña ——————————————— */

type Area = 'acme' | 'envio' | 'pagos' | 'cliente';

const NOMBRE_AREA: Record<Area, string> = {
  acme: 'Ganancia de ACME',
  envio: 'Envío',
  pagos: 'Pagos e IGV',
  cliente: 'Lo que ve el cliente',
};

/** Separa la configuración por pestaña. Los "grupos" (en qué línea lo ve el cliente) cuentan solo en "Lo que ve el cliente". */
function porArea(c: PricingConfig): Record<Area, string> {
  const { group: _g1, ...tarifa } = c.service_fee;
  const { group: _g2, ...condicion } = c.product_markup;
  const { group: _g3, ...envio } = c.delivery;
  const { group: _g4, ...locales } = c.multi_store;
  const { group: _g5, ...pasarelas } = c.gateways;
  return {
    acme: JSON.stringify([tarifa, condicion, c.merchant_rules]),
    envio: JSON.stringify([envio, locales]),
    pagos: JSON.stringify([pasarelas, c.igv]),
    cliente: JSON.stringify([
      c.display,
      c.service_fee.group,
      c.product_markup.group,
      c.delivery.group,
      c.multi_store.group,
      c.gateways.group,
    ]),
  };
}

const pct = (n: number) => `${r2(n * 100)}%`;

function textoTramos(t: PricingConfig['service_fee']['tiers']): string {
  if (t.length === 1) return pct(t[0].rate);
  return t.map((x, i) => (x.up_to == null ? `${pct(x.rate)} si pasa de S/ ${t[i - 1]?.up_to ?? 0}` : `${pct(x.rate)} hasta S/ ${x.up_to}`)).join(', ');
}

const MODO_CORTO: Record<GatewayMode, string> = {
  cost: 'el cliente paga lo que cobra la pasarela',
  percent: 'porcentaje propio',
  absorb: 'lo paga ACME',
};

/** Tarjeta del resumen: qué se cobra hoy, dicho en simple, y un botón para cambiarlo. */
function Resumen({ draft, onIr }: { draft: PricingConfig; onIr: (p: Pestana) => void }) {
  const sf = draft.service_fee;
  const pm = draft.product_markup;
  const sp = draft.delivery.sector_pricing;
  const fees = sp.points.map((p) => p.fee);
  const base = sf.base.map((b) => ({ products: 'productos', delivery: 'envío', multi_store: 'recargo por locales' })[b]).join(' + ');
  const extrasTarifa = [
    sf.fixed ? `+ S/ ${sf.fixed.toFixed(2)} fijo` : '',
    sf.min ? `mínimo S/ ${sf.min.toFixed(2)}` : '',
    sf.max ? `tope S/ ${sf.max.toFixed(2)}` : '',
  ].filter(Boolean);
  const acumulado = draft.multi_store.rates.reduce((a, b) => a + b, 0);
  const express = draft.delivery.service_surcharges.express ?? 0;
  const lab = draft.display.labels;

  const tarjetas: { pestana: Pestana; titulo: string; lineas: ReactNode[] }[] = [
    {
      pestana: 'acme',
      titulo: 'Ganancia de ACME',
      lineas: [
        sf.enabled ? (
          <>
            <b>Tarifa de servicio:</b> {textoTramos(sf.tiers)} sobre {base || 'nada'}
            {extrasTarifa.length ? ` (${extrasTarifa.join(', ')})` : ''}.
          </>
        ) : (
          <>
            <b>Tarifa de servicio:</b> apagada.
          </>
        ),
        pm.rate || pm.fixed_per_unit ? (
          <>
            <b>Dentro del precio del producto:</b> {[pm.rate ? pct(pm.rate) : '', pm.fixed_per_unit ? `S/ ${pm.fixed_per_unit.toFixed(2)} por unidad` : ''].filter(Boolean).join(' + ')}.
          </>
        ) : (
          <>
            <b>Dentro del precio del producto:</b> nada.
          </>
        ),
        <>
          <b>Sin tarifa:</b> {sf.exempt_categories.length ? sf.exempt_categories.join(', ') : 'ninguna categoría'}.
        </>,
        <>
          <b>Negocios con regla propia:</b> {draft.merchant_rules.length || 'ninguno'}.
        </>,
      ],
    },
    {
      pestana: 'envio',
      titulo: 'Envío',
      lineas: [
        sp.enabled && fees.length ? (
          <>
            <b>Por el mapa:</b> {fees.length} puntos, de S/ {Math.min(...fees).toFixed(2)} a S/ {Math.max(...fees).toFixed(2)}.
          </>
        ) : (
          <>
            <b>Por distancia:</b> {draft.delivery.zones.length} zonas (el mapa está apagado).
          </>
        ),
        <>
          <b>Varios locales:</b> hasta {draft.multi_store.rates.length + 1} por pedido, el envío sube hasta {pct(acumulado)}.
        </>,
        <>
          <b>Express:</b> {express ? `+${pct(express)} al envío` : 'sin recargo'}.
        </>,
      ],
    },
    {
      pestana: 'pagos',
      titulo: 'Pagos e IGV',
      lineas: [
        ...PASARELAS.map(({ key, corto }) => {
          const g = draft.gateways[key];
          return (
            <>
              <b>{corto}:</b> {g.mode === 'percent' ? `${pct(g.rate)}${g.fixed ? ` + S/ ${g.fixed.toFixed(2)}` : ''}` : MODO_CORTO[g.mode]}.
            </>
          );
        }),
        <>
          <b>IGV:</b> {draft.igv.mode === 'none' ? 'no se cobra' : `${pct(draft.igv.rate)} ${draft.igv.mode === 'added' ? 'sumado encima' : 'incluido en el precio'}`}.
        </>,
      ],
    },
    {
      pestana: 'cliente',
      titulo: 'Lo que ve el cliente',
      lineas: [
        <>
          Al pagar ve 3 líneas: <b>{lab.producto}</b>, <b>{lab.envio}</b> y <b>{lab.comision}</b>.
        </>,
        <>
          La tarifa de servicio va en <b>{lab[sf.group]}</b> y la comisión de pago en <b>{lab[draft.gateways.group]}</b>.
        </>,
      ],
    },
  ];

  return (
    <>
      <div className="cobros-resumen">
        {tarjetas.map((t) => (
          <article key={t.pestana} className="cobros-resumen__tarjeta">
            <header>
              <h3>{t.titulo}</h3>
              <button type="button" className="btn btn--secondary" onClick={() => onIr(t.pestana)}>
                Cambiar
              </button>
            </header>
            <ul>
              {t.lineas.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <div className="cobros-resumen__probar">
        <span>¿Quieres ver cuánto pagaría un cliente con estos valores?</span>
        <button type="button" className="btn btn--primary" onClick={() => onIr('probar')}>
          Probar un pedido
        </button>
      </div>
    </>
  );
}

/** Opciones que casi nunca se tocan: quedan cerradas para no recargar la pantalla. */
function MasOpciones({ titulo = 'Más opciones', children }: { titulo?: string; children: ReactNode }) {
  return (
    <details className="cobros-mas">
      <summary>{titulo}</summary>
      <div className="cobros-mas__cuerpo">{children}</div>
    </details>
  );
}

export function PricingAdminPage() {
  const portal = useContext(PortalContext);
  const [datos, setDatos] = useState<PricingConfigResponse | null>(null);
  const [draft, setDraft] = useState<PricingConfig | null>(null);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [pestana, setPestana] = useState<Pestana>('resumen');
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [punto, setPunto] = useState<number | null>(null);
  const [agregando, setAgregando] = useState(false);
  const [nuevaCategoria, setNuevaCategoria] = useState('');
  const [negocioNuevo, setNegocioNuevo] = useState('');
  const [motivo, setMotivo] = useState('');
  const [historialClave, setHistorialClave] = useState(0);
  const primera = useRef(true);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const r = await adminPricingService.fetchConfig();
      setDatos(r);
      setDraft(clonar(r.config));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!primera.current) return;
    primera.current = false;
    void cargar();
    adminPricingService
      .fetchBranches()
      .then(setBranches)
      .catch(() => setBranches([]));
  }, [cargar]);

  const sucio = useMemo(() => !!datos && !!draft && JSON.stringify(datos.config) !== JSON.stringify(draft), [datos, draft]);

  const areasCambiadas = useMemo<Area[]>(() => {
    if (!datos || !draft || !sucio) return [];
    const a = porArea(datos.config);
    const b = porArea(draft);
    return (Object.keys(a) as Area[]).filter((k) => a[k] !== b[k]);
  }, [datos, draft, sucio]);

  const negocios = useMemo(() => {
    const m = new Map<string, string>();
    branches.forEach((b) => m.set(b.merchant_id, b.merchant_name));
    return [...m.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [branches]);

  const sectores = useMemoSectores(draft);

  if (portal.currentScopeType !== 'platform') {
    return <div>Esta vista es solo para administradores de ACME.</div>;
  }

  const editar = (fn: (c: PricingConfig) => void) =>
    setDraft((actual) => {
      if (!actual) return actual;
      const c = clonar(actual);
      fn(c);
      return c;
    });

  const guardar = async () => {
    if (!draft) return;
    setGuardando(true);
    setError(null);
    try {
      const r = await adminPricingService.saveConfig(draft, motivo);
      await cargar();
      setMotivo('');
      setHistorialClave((k) => k + 1);
      setAviso(`Guardado como versión ${r.version_id}. Los pedidos nuevos ya se cobran así (en menos de un minuto).`);
      setTimeout(() => setAviso(null), 6000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const coverage = datos?.coverage?.points ?? [];
  const costos = datos?.gateway_costs;
  const marca = (a: Area) => (areasCambiadas.includes(a) ? 'sin guardar' : undefined);

  return (
    <AdminPageFrame
      title="Cobros"
      description="Cuánto paga el cliente y cuánto gana ACME. Mira el resumen, cambia lo que necesites y pruébalo con un pedido antes de guardar."
      breadcrumbs={[{ label: 'Admin', to: AppRoutes.portal.admin.root }, { label: 'Cobros' }]}
      contextItems={[]}
    >
      <div className="cobros-estado">
        {datos ? (
          <span>
            {datos.saved && datos.updated_at
              ? `${datos.version_id ? `Versión ${datos.version_id} vigente · ` : ''}guardada el ${new Date(datos.updated_at).toLocaleString('es-PE')}`
              : 'Aún no se guardó nada: se cobra con los valores de fábrica.'}
          </span>
        ) : null}
        {aviso ? <StatusPill label={aviso} tone="success" /> : null}
      </div>
      {error ? <div className="account-alert account-alert--error">{error}</div> : null}

      {!draft || !datos ? (
        error ? null : <SectionSkeleton />
      ) : (
        <>
          <AdminTabs
            activeTabId={pestana}
            onChange={(id) => setPestana(id as Pestana)}
            tabs={[
              { id: 'resumen', label: 'Resumen' },
              { id: 'acme', label: 'Ganancia de ACME', badge: marca('acme') },
              { id: 'envio', label: 'Envío', badge: marca('envio') },
              { id: 'pagos', label: 'Pagos e IGV', badge: marca('pagos') },
              { id: 'cliente', label: 'Lo que ve el cliente', badge: marca('cliente') },
              { id: 'probar', label: 'Probar un pedido' },
              { id: 'historial', label: 'Historial' },
            ]}
          />

          {pestana === 'resumen' ? <Resumen draft={draft} onIr={setPestana} /> : null}

          {pestana === 'historial' ? (
            <>
              <Historial
                key={historialClave}
                sucio={sucio}
                onRestaurado={async (v) => {
                  await cargar();
                  setAviso(`Se volvió a esa configuración. Quedó como versión ${v}.`);
                  setTimeout(() => setAviso(null), 6000);
                }}
              />
              <SectionCard title="Valores de fábrica" description="Pone en pantalla los valores con los que ACME empezó. No se aplican hasta que guardes.">
                <div>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={guardando}
                    onClick={() => {
                      if (window.confirm('¿Poner los valores de fábrica? Se aplican recién al guardar.')) setDraft(clonar(datos.defaults));
                    }}
                  >
                    Poner valores de fábrica
                  </button>
                </div>
              </SectionCard>
            </>
          ) : null}

          {pestana === 'probar' ? <Simulador draft={draft} coverage={coverage} branches={branches} /> : null}

          {pestana === 'acme' ? (
            <>
              <SectionCard title="Tarifa de servicio" description="Lo que ACME cobra por cada compra con la app.">
                <CheckboxField label="Cobrar tarifa de servicio" checked={draft.service_fee.enabled} onChange={(e) => editar((c) => void (c.service_fee.enabled = e.target.checked))} />
                {draft.service_fee.enabled ? (
                  <>
                    <Bloque label="Se calcula sobre">
                      <div className="cobros-checks">
                        {(
                          [
                            ['products', 'Los productos'],
                            ['delivery', 'El envío de la moto'],
                            ['multi_store', 'El recargo por varios locales'],
                          ] as const
                        ).map(([k, label]) => (
                          <CheckboxField
                            key={k}
                            label={label}
                            checked={draft.service_fee.base.includes(k)}
                            onChange={(e) =>
                              editar((c) => {
                                const set = new Set(c.service_fee.base);
                                if (e.target.checked) set.add(k);
                                else set.delete(k);
                                c.service_fee.base = [...set];
                              })
                            }
                          />
                        ))}
                      </div>
                    </Bloque>
                    <Bloque label="Porcentaje según el monto" hint="Pedidos más grandes pueden pagar un porcentaje menor.">
                      <div className="cobros-tabla cobros-tabla--angosta">
                        {draft.service_fee.tiers.map((t, i) => {
                          const ultimo = i === draft.service_fee.tiers.length - 1;
                          return (
                            <div key={i} className="cobros-tabla__fila cobros-tabla__fila--3">
                              {ultimo ? (
                                <span className="cobros-tenue">{i === 0 ? 'Cualquier monto' : `Más de S/ ${draft.service_fee.tiers[i - 1].up_to}`}</span>
                              ) : (
                                <Soles value={t.up_to ?? 0} onChange={(v) => editar((c) => void (c.service_fee.tiers[i].up_to = v))} step={10} />
                              )}
                              <Porcentaje value={t.rate} onChange={(v) => editar((c) => void (c.service_fee.tiers[i].rate = v))} />
                              <button
                                type="button"
                                className="btn btn--ghost"
                                disabled={draft.service_fee.tiers.length === 1}
                                onClick={() =>
                                  editar((c) => {
                                    c.service_fee.tiers.splice(i, 1);
                                    c.service_fee.tiers[c.service_fee.tiers.length - 1].up_to = null;
                                  })
                                }
                              >
                                Quitar
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      <div>
                        <button
                          type="button"
                          className="btn btn--ghost"
                          onClick={() =>
                            editar((c) => {
                              const t = c.service_fee.tiers;
                              const prev = t.length > 1 ? t[t.length - 2].up_to ?? 0 : 0;
                              t[t.length - 1].up_to = prev + 100;
                              t.push({ up_to: null, rate: t[t.length - 1].rate });
                            })
                          }
                        >
                          + Añadir tramo
                        </button>
                      </div>
                    </Bloque>
                    <Bloque label="Categorías que no pagan tarifa" hint="Ej.: Bebidas ACME. No importan mayúsculas ni tildes.">
                      <div className="cobros-chips">
                        {draft.service_fee.exempt_categories.map((cat) => (
                          <span key={cat} className="cobros-chip">
                            {cat}
                            <button type="button" onClick={() => editar((c) => void (c.service_fee.exempt_categories = c.service_fee.exempt_categories.filter((x) => x !== cat)))}>
                              ×
                            </button>
                          </span>
                        ))}
                        <input
                          className="cobros-chip-input"
                          placeholder="Añadir categoría y Enter"
                          value={nuevaCategoria}
                          onChange={(e) => setNuevaCategoria(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && nuevaCategoria.trim()) {
                              e.preventDefault();
                              const v = nuevaCategoria.trim();
                              editar((c) => void (c.service_fee.exempt_categories = [...new Set([...c.service_fee.exempt_categories, v])]));
                              setNuevaCategoria('');
                            }
                          }}
                        />
                      </div>
                    </Bloque>
                    <MasOpciones titulo="Más opciones de la tarifa (fijo, mínimo, tope, cómo se aplican los tramos)">
                      <Fila>
                        <FieldGroup label="Monto fijo por pedido" hint="Se suma a la tarifa.">
                          <Soles value={draft.service_fee.fixed} onChange={(v) => editar((c) => void (c.service_fee.fixed = v))} />
                        </FieldGroup>
                        <FieldGroup label="Tarifa mínima" hint="0 = sin mínimo.">
                          <Soles value={draft.service_fee.min} onChange={(v) => editar((c) => void (c.service_fee.min = v))} />
                        </FieldGroup>
                        <FieldGroup label="Tarifa máxima" hint="0 = sin tope.">
                          <Soles value={draft.service_fee.max} onChange={(v) => editar((c) => void (c.service_fee.max = v))} />
                        </FieldGroup>
                      </Fila>
                      <Fila>
                        <FieldGroup label="El tramo lo decide">
                          <SelectField
                            value={draft.service_fee.tier_by}
                            onChange={(e) => editar((c) => void (c.service_fee.tier_by = e.target.value as 'products' | 'base'))}
                            options={[
                              { value: 'base', label: 'El mismo monto sobre el que se cobra' },
                              { value: 'products', label: 'Lo que suman los productos' },
                            ]}
                          />
                        </FieldGroup>
                        <FieldGroup label="Cómo se aplican los tramos">
                          <SelectField
                            value={draft.service_fee.tier_mode}
                            onChange={(e) => editar((c) => void (c.service_fee.tier_mode = e.target.value as 'whole' | 'progressive'))}
                            options={[
                              { value: 'whole', label: 'El % del tramo va sobre todo (S/ 150 → 8% de 150)' },
                              { value: 'progressive', label: 'Escalonado (12% de 100 + 8% de los 50 que pasan)' },
                            ]}
                          />
                        </FieldGroup>
                      </Fila>
                      <CheckboxField
                        label="Si el pedido es solo de categorías sin tarifa, igual paga la tarifa sobre todo (mantenimiento)"
                        checked={draft.service_fee.exempt_only_orders_pay}
                        onChange={(e) => editar((c) => void (c.service_fee.exempt_only_orders_pay = e.target.checked))}
                      />
                    </MasOpciones>
                  </>
                ) : null}
              </SectionCard>

              <SectionCard
                title="Ganancia dentro del precio del producto"
                description="ACME sube el precio que ve el cliente; el local recibe su precio completo. Déjalo en 0 si no lo usas."
              >
                <Fila>
                  <FieldGroup label="Porcentaje sobre cada producto">
                    <Porcentaje value={draft.product_markup.rate} onChange={(v) => editar((c) => void (c.product_markup.rate = v))} max={500} />
                  </FieldGroup>
                  <FieldGroup label="Monto fijo por unidad">
                    <Soles value={draft.product_markup.fixed_per_unit} onChange={(v) => editar((c) => void (c.product_markup.fixed_per_unit = v))} />
                  </FieldGroup>
                </Fila>
                <Nota>Las categorías sin tarifa (Bebidas ACME) tampoco llevan este aumento.</Nota>
              </SectionCard>

              <SectionCard title="Excepciones por negocio" description="Un negocio puede tener su propio porcentaje o no pagar tarifa. Lo que dejes vacío usa lo general.">
                {draft.merchant_rules.length ? (
                  <div className="cobros-tabla">
                    <div className="cobros-tabla__cab cobros-tabla__cab--6">
                      <span>Negocio</span>
                      <span>Aumento %</span>
                      <span>Aumento S/ por unidad</span>
                      <span>Tarifa propia %</span>
                      <span>Sin tarifa</span>
                      <span />
                    </div>
                    {draft.merchant_rules.map((rule, i) => {
                      const set = (cambio: Partial<MerchantRule>) => editar((c) => void Object.assign(c.merchant_rules[i], cambio));
                      return (
                        <div key={rule.merchant_id} className="cobros-tabla__fila cobros-tabla__fila--6">
                          <strong>{rule.name || negocios.find((n) => n.value === rule.merchant_id)?.label || rule.merchant_id.slice(0, 8)}</strong>
                          <Opcional value={rule.markup_rate} onChange={(v) => set({ markup_rate: v })} porcentaje />
                          <Opcional value={rule.markup_fixed_per_unit} onChange={(v) => set({ markup_fixed_per_unit: v })} />
                          <Opcional value={rule.service_fee_rate} onChange={(v) => set({ service_fee_rate: v })} porcentaje disabled={rule.service_fee_exempt} />
                          <CheckboxField label="Exento" checked={rule.service_fee_exempt} onChange={(e) => set({ service_fee_exempt: e.target.checked })} />
                          <button type="button" className="btn btn--ghost" onClick={() => editar((c) => void c.merchant_rules.splice(i, 1))}>
                            Quitar
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <Nota>Ningún negocio tiene excepciones: todos usan lo general.</Nota>
                )}
                <div className="cobros-agregar">
                  <SelectField
                    value={negocioNuevo}
                    style={{ width: 'auto', flex: '1 1 260px', maxWidth: 420 }}
                    onChange={(e) => setNegocioNuevo(e.target.value)}
                    options={[
                      { value: '', label: 'Elige un negocio para darle una excepción' },
                      ...negocios.filter((n) => !draft.merchant_rules.some((r) => r.merchant_id === n.value)),
                    ]}
                  />
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={!negocioNuevo}
                    onClick={() => {
                      const n = negocios.find((x) => x.value === negocioNuevo);
                      editar((c) =>
                        void c.merchant_rules.push({
                          merchant_id: negocioNuevo,
                          name: n?.label ?? '',
                          markup_rate: null,
                          markup_fixed_per_unit: null,
                          service_fee_rate: null,
                          service_fee_exempt: false,
                        }),
                      );
                      setNegocioNuevo('');
                    }}
                  >
                    Añadir
                  </button>
                </div>
              </SectionCard>
            </>
          ) : null}

          {pestana === 'envio' ? (
            <>
              <SectionCard
                title="Precio del envío en el mapa"
                description="Cada número es un punto con su precio. El cliente paga el del punto más cercano a su casa; si el local está en una zona más cara, se cobra el mayor."
                actions={
                  draft.delivery.sector_pricing.enabled ? (
                    <button type="button" className={`btn ${agregando ? 'btn--primary' : 'btn--secondary'}`} onClick={() => setAgregando((v) => !v)}>
                      {agregando ? 'Toca el mapa para poner el punto' : 'Añadir punto'}
                    </button>
                  ) : undefined
                }
              >
                <CheckboxField
                  label="Usar los precios del mapa (si lo apagas, se cobra por distancia)"
                  checked={draft.delivery.sector_pricing.enabled}
                  onChange={(e) => editar((c) => void (c.delivery.sector_pricing.enabled = e.target.checked))}
                />
                {draft.delivery.sector_pricing.enabled ? (
                  <>
                    <PricingMap
                      points={draft.delivery.sector_pricing.points}
                      coverage={coverage}
                      selected={punto}
                      onPointClick={(i) => {
                        setPunto(i);
                        setAgregando(false);
                      }}
                      onMapClick={(pos) => {
                        if (!agregando) return;
                        editar((c) =>
                          void c.delivery.sector_pricing.points.push({
                            ...pos,
                            fee: draft.delivery.sector_pricing.center_fee,
                            sector: punto != null ? draft.delivery.sector_pricing.points[punto]?.sector ?? 'Nuevo sector' : 'Nuevo sector',
                            source: 'admin',
                          }),
                        );
                        setPunto(draft.delivery.sector_pricing.points.length);
                        setAgregando(false);
                      }}
                    />
                    {punto != null && draft.delivery.sector_pricing.points[punto] ? (
                      <div className="cobros-punto">
                        <strong>Punto elegido</strong>
                        <FieldGroup label="Precio de envío">
                          <Soles
                            value={draft.delivery.sector_pricing.points[punto].fee}
                            onChange={(v) => editar((c) => void (c.delivery.sector_pricing.points[punto].fee = v))}
                            step={0.5}
                          />
                        </FieldGroup>
                        <FieldGroup label="Sector">
                          <input
                            className="cobros-texto"
                            value={draft.delivery.sector_pricing.points[punto].sector}
                            onChange={(e) => editar((c) => void (c.delivery.sector_pricing.points[punto].sector = e.target.value))}
                          />
                        </FieldGroup>
                        <button
                          type="button"
                          className="btn btn--ghost"
                          onClick={() => {
                            editar((c) => void c.delivery.sector_pricing.points.splice(punto, 1));
                            setPunto(null);
                          }}
                        >
                          Borrar punto
                        </button>
                      </div>
                    ) : (
                      <Nota>Toca un número del mapa para cambiar su precio o borrarlo.</Nota>
                    )}
                    <MasOpciones titulo={`Cambiar el precio de un sector completo (${sectores.length} sectores)`}>
                      <div className="cobros-sectores">
                        {sectores.map((s) => (
                          <div key={s.sector} className="cobros-sector">
                            <i style={{ background: colorDePrecio(s.fee ?? s.hasta, sectores[0]?.min ?? 0, sectores[0]?.max ?? 0) }} />
                            <span>
                              {s.sector} <em>({s.count} puntos)</em>
                            </span>
                            <Opcional
                              value={s.fee}
                              placeholder={`${s.desde}–${s.hasta}`}
                              onChange={(v) =>
                                v != null && editar((c) => c.delivery.sector_pricing.points.forEach((p) => p.sector === s.sector && (p.fee = v)))
                              }
                            />
                            {s.fee == null ? <em className="cobros-tenue">precios distintos ({s.desde} a {s.hasta}); escribe uno para igualarlos</em> : null}
                          </div>
                        ))}
                      </div>
                    </MasOpciones>
                  </>
                ) : null}
              </SectionCard>

              <SectionCard title="Pedidos de 2 o más locales" description="Por cada local extra, el envío sube un porcentaje.">
                <div className="cobros-tabla cobros-tabla--angosta">
                  {draft.multi_store.rates.map((rate, i) => (
                    <div key={i} className="cobros-tabla__fila cobros-tabla__fila--3">
                      <span>
                        {i + 2}° local <em className="cobros-tenue">(en total +{r2(draft.multi_store.rates.slice(0, i + 1).reduce((a, b) => a + b, 0) * 100)}%)</em>
                      </span>
                      <Porcentaje value={rate} onChange={(v) => editar((c) => void (c.multi_store.rates[i] = v))} />
                      <button
                        type="button"
                        className="btn btn--ghost"
                        disabled={i !== draft.multi_store.rates.length - 1}
                        onClick={() => editar((c) => void c.multi_store.rates.pop())}
                      >
                        Quitar
                      </button>
                    </div>
                  ))}
                </div>
                <div className="cobros-agregar">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={draft.multi_store.rates.length + 1 >= MAX_CART_BRANCHES}
                    onClick={() => editar((c) => void c.multi_store.rates.push(c.multi_store.rates[c.multi_store.rates.length - 1] ?? 0.1))}
                  >
                    + Permitir un local más
                  </button>
                  <Nota>
                    Hoy se juntan hasta {draft.multi_store.rates.length + 1} locales por pedido (la web y la app aceptan hasta {MAX_CART_BRANCHES}).
                  </Nota>
                </div>
                <MasOpciones titulo="Tope del recargo">
                  <Fila>
                    <FieldGroup label="Tope del recargo" hint="0 = sin tope.">
                      <Soles value={draft.multi_store.max_amount} onChange={(v) => editar((c) => void (c.multi_store.max_amount = v))} />
                    </FieldGroup>
                  </Fila>
                </MasOpciones>
              </SectionCard>

              <SectionCard title="Recargos" description="Se suman al envío en casos especiales.">
                <Fila>
                  <FieldGroup label="Express">
                    <Porcentaje value={draft.delivery.service_surcharges.express ?? 0} onChange={(v) => editar((c) => void (c.delivery.service_surcharges.express = v))} />
                  </FieldGroup>
                  <FieldGroup label="Zona alta o difícil">
                    <Soles value={draft.delivery.difficult_zone_fee} onChange={(v) => editar((c) => void (c.delivery.difficult_zone_fee = v))} />
                  </FieldGroup>
                  <FieldGroup label="Espera o segunda visita">
                    <Soles value={draft.delivery.wait_or_second_visit_fee} onChange={(v) => editar((c) => void (c.delivery.wait_or_second_visit_fee = v))} />
                  </FieldGroup>
                </Fila>
                <MasOpciones titulo="Recargo por peso">
                  <Fila>
                    <FieldGroup label="Peso incluido">
                      <Numero value={draft.delivery.weight.included_kg} sufijo="kg" onChange={(v) => editar((c) => void (c.delivery.weight.included_kg = v))} />
                    </FieldGroup>
                    <FieldGroup label="Cada">
                      <Numero value={draft.delivery.weight.step_kg} sufijo="kg" step={0.5} onChange={(v) => editar((c) => void (c.delivery.weight.step_kg = Math.max(0.01, v)))} />
                    </FieldGroup>
                    <FieldGroup label="se cobra">
                      <Soles value={draft.delivery.weight.fee_per_step} onChange={(v) => editar((c) => void (c.delivery.weight.fee_per_step = v))} />
                    </FieldGroup>
                  </Fila>
                </MasOpciones>
              </SectionCard>

              <SectionCard
                title="Cobro por distancia (respaldo)"
                description={
                  draft.delivery.sector_pricing.enabled
                    ? 'Solo se usa si no hay coordenadas del cliente. Normalmente no hace falta tocarlo.'
                    : 'El mapa está apagado: el envío se cobra con estas zonas.'
                }
              >
                <MasOpciones titulo="Ver zonas, fuera de la ciudad y redondeo">
                  <div className="cobros-tabla">
                    <div className="cobros-tabla__cab cobros-tabla__cab--3">
                      <span>Zona</span>
                      <span>Hasta km</span>
                      <span>Precio</span>
                    </div>
                    {draft.delivery.zones.map((z, i) => (
                      <div key={z.code} className="cobros-tabla__fila cobros-tabla__fila--3">
                        <span>
                          <strong>{z.label ?? `Zona ${z.code}`}</strong> <em className="cobros-tenue">{z.name}</em>
                        </span>
                        {z.code === 'D' ? (
                          <span className="cobros-tenue">Fuera de ciudad</span>
                        ) : (
                          <Numero value={z.max_distance_km ?? 0} step={0.5} sufijo="km" onChange={(v) => editar((c) => void (c.delivery.zones[i].max_distance_km = v))} />
                        )}
                        <Soles value={z.base_fee} step={0.5} onChange={(v) => editar((c) => void (c.delivery.zones[i].base_fee = v))} />
                      </div>
                    ))}
                  </div>
                  <Fila>
                    <FieldGroup label="Fuera de la ciudad: base">
                      <Soles value={draft.delivery.outside_city.base_fee} onChange={(v) => editar((c) => void (c.delivery.outside_city.base_fee = v))} />
                    </FieldGroup>
                    <FieldGroup label="Fuera de la ciudad: por km">
                      <Soles value={draft.delivery.outside_city.cost_per_km} onChange={(v) => editar((c) => void (c.delivery.outside_city.cost_per_km = v))} />
                    </FieldGroup>
                    <FieldGroup label="Redondear el envío a" hint="0 = sin redondeo.">
                      <Soles value={draft.delivery.rounding_increment} step={0.1} onChange={(v) => editar((c) => void (c.delivery.rounding_increment = v))} />
                    </FieldGroup>
                    <FieldGroup label="Redondeo">
                      <SelectField
                        value={draft.delivery.rounding_mode}
                        onChange={(e) => editar((c) => void (c.delivery.rounding_mode = e.target.value as 'nearest'))}
                        options={[
                          { value: 'nearest', label: 'Al más cercano' },
                          { value: 'up', label: 'Hacia arriba' },
                          { value: 'down', label: 'Hacia abajo' },
                        ]}
                      />
                    </FieldGroup>
                  </Fila>
                </MasOpciones>
              </SectionCard>
            </>
          ) : null}

          {pestana === 'pagos' ? (
            <>
              <SectionCard title="Comisión por medio de pago" description="Cada pasarela le cobra a ACME. Aquí decides si eso lo paga el cliente o ACME.">
                <div className="cobros-pasarelas">
                  {PASARELAS.map(({ key, titulo }) => {
                    const g = draft.gateways[key];
                    const costo = costos?.[key];
                    return (
                      <div key={key} className="cobros-pasarela">
                        <div className="cobros-pasarela__nombre">
                          <strong>{titulo}</strong>
                          {costo ? (
                            <span className="cobros-tenue" title={costo.note}>
                              Le cuesta a ACME: {r2(costo.rate * 100)}%{costo.fixed ? ` + S/ ${costo.fixed.toFixed(2)}` : ''}
                              {costo.igv ? ' + IGV' : ''}
                              {costo.min_fee ? ` · mínimo S/ ${costo.min_fee.toFixed(2)}` : ''}
                            </span>
                          ) : null}
                        </div>
                        <SelectField
                          value={g.mode}
                          onChange={(e) => editar((c) => void (c.gateways[key].mode = e.target.value as GatewayMode))}
                          options={MODOS_PASARELA}
                        />
                        {g.mode === 'percent' ? (
                          <div className="cobros-pasarela__propio">
                            <Porcentaje value={g.rate} onChange={(v) => editar((c) => void (c.gateways[key].rate = v))} step={0.05} />
                            <Soles value={g.fixed} onChange={(v) => editar((c) => void (c.gateways[key].fixed = v))} />
                          </div>
                        ) : (
                          <span />
                        )}
                      </div>
                    );
                  })}
                </div>
                <Nota>El porcentaje propio va sobre el total que paga el cliente, comisión incluida. El costo de cada pasarela viene del contrato y no se cambia aquí.</Nota>
              </SectionCard>
              <SectionCard title="IGV" description="El IGV de los productos lo ve cada local. Aquí decides el IGV de lo que cobra ACME.">
                <Fila>
                  <FieldGroup label="Cómo se cobra">
                    <SelectField
                      value={draft.igv.mode}
                      onChange={(e) => editar((c) => void (c.igv.mode = e.target.value as PricingConfig['igv']['mode']))}
                      options={[
                        { value: 'added', label: 'Sumado encima (el envío llega completo)' },
                        { value: 'included', label: 'Incluido en el precio (sale más barato)' },
                        { value: 'none', label: 'No se cobra IGV' },
                      ]}
                    />
                  </FieldGroup>
                  {draft.igv.mode !== 'none' ? (
                    <FieldGroup label="Tasa">
                      <Porcentaje value={draft.igv.rate} onChange={(v) => editar((c) => void (c.igv.rate = v))} />
                    </FieldGroup>
                  ) : null}
                </Fila>
                {draft.igv.mode !== 'none' ? (
                  <Bloque label="Se aplica a">
                    <div className="cobros-checks">
                      {(
                        [
                          ['delivery', 'Envío de la moto'],
                          ['multi_store', 'Recargo por locales'],
                          ['service_fee', 'Tarifa de servicio'],
                          ['product_markup', 'Ganancia en productos'],
                        ] as const
                      ).map(([k, label]) => (
                        <CheckboxField
                          key={k}
                          label={label}
                          checked={draft.igv.applies_to[k]}
                          onChange={(e) => editar((c) => void (c.igv.applies_to[k] = e.target.checked))}
                        />
                      ))}
                    </div>
                  </Bloque>
                ) : null}
              </SectionCard>
            </>
          ) : null}

          {pestana === 'cliente' ? (
            <SectionCard
              title="Lo que ve el cliente al pagar"
              description="Al pagar solo hay 3 líneas. Elige cómo se llama cada una y en cuál entra cada cobro."
            >
              <Fila>
                {GRUPOS.map((g) => (
                  <FieldGroup key={g.value} label={`Nombre de la línea "${g.label}"`}>
                    <input
                      className="cobros-texto"
                      value={draft.display.labels[g.value]}
                      onChange={(e) => editar((c) => void (c.display.labels[g.value] = e.target.value))}
                    />
                  </FieldGroup>
                ))}
              </Fila>
              <div className="cobros-tabla">
                <div className="cobros-tabla__cab cobros-tabla__cab--3">
                  <span>Cobro</span>
                  <span>Va en la línea</span>
                  <span />
                </div>
                {(
                  [
                    ['Ganancia en productos', draft.product_markup.group, (c: PricingConfig, v: ClientGroup) => (c.product_markup.group = v)],
                    ['Envío de la moto', draft.delivery.group, (c: PricingConfig, v: ClientGroup) => (c.delivery.group = v)],
                    ['Recargo por locales', draft.multi_store.group, (c: PricingConfig, v: ClientGroup) => (c.multi_store.group = v)],
                    ['Tarifa de servicio', draft.service_fee.group, (c: PricingConfig, v: ClientGroup) => (c.service_fee.group = v)],
                    ['Comisión de pago', draft.gateways.group, (c: PricingConfig, v: ClientGroup) => (c.gateways.group = v)],
                  ] as const
                ).map(([label, value, set]) => (
                  <div key={label} className="cobros-tabla__fila cobros-tabla__fila--3">
                    <span>{label}</span>
                    <SelectField
                      value={value}
                      onChange={(e) => editar((c) => void set(c, e.target.value as ClientGroup))}
                      options={GRUPOS.map((g) => ({ value: g.value, label: draft.display.labels[g.value] || g.label }))}
                    />
                    <span />
                  </div>
                ))}
              </div>
              <Nota>El precio del local siempre va en la línea de producto. El IGV de cada cobro va en la misma línea que ese cobro. La propina sale aparte.</Nota>
            </SectionCard>
          ) : null}

          {sucio ? (
            <div className="cobros-guardar">
              <div className="cobros-guardar__texto">
                <strong>Cambios sin guardar</strong>
                <span>{areasCambiadas.map((a) => NOMBRE_AREA[a]).join(' · ') || 'Varios'}</span>
              </div>
              <input
                className="cobros-motivo"
                placeholder="¿Por qué el cambio? (queda en el historial)"
                value={motivo}
                maxLength={500}
                onChange={(e) => setMotivo(e.target.value)}
              />
              <button type="button" className="btn btn--ghost" disabled={guardando} onClick={() => setPestana('probar')}>
                Probar antes
              </button>
              <button type="button" className="btn btn--ghost" disabled={guardando} onClick={() => setDraft(clonar(datos.config))}>
                Descartar
              </button>
              <button type="button" className="btn btn--primary" disabled={guardando} onClick={() => void guardar()}>
                {guardando ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          ) : null}
        </>
      )}
    </AdminPageFrame>
  );
}

function useMemoSectores(draft: PricingConfig | null) {
  return useMemo(() => {
    const pts = draft?.delivery.sector_pricing.points ?? [];
    const fees = pts.map((p) => p.fee);
    const min = fees.length ? Math.min(...fees) : 0;
    const max = fees.length ? Math.max(...fees) : 0;
    const m = new Map<string, { sector: string; count: number; fees: Set<number> }>();
    pts.forEach((p) => {
      const s = m.get(p.sector) ?? { sector: p.sector, count: 0, fees: new Set<number>() };
      s.count += 1;
      s.fees.add(p.fee);
      m.set(p.sector, s);
    });
    return [...m.values()]
      .map((s) => ({
        sector: s.sector,
        count: s.count,
        fee: s.fees.size === 1 ? [...s.fees][0] : null,
        desde: Math.min(...s.fees),
        hasta: Math.max(...s.fees),
        min,
        max,
      }))
      .sort((a, b) => (a.fee ?? 0) - (b.fee ?? 0));
  }, [draft]);
}

/** Valor que puede quedar vacio (= usa la regla general). */
function Opcional({
  value,
  onChange,
  porcentaje,
  disabled,
  placeholder = 'general',
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  porcentaje?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const mostrado = value == null ? '' : porcentaje ? String(r2(value * 100)) : String(value);
  return (
    <div className={`cobros-input ${porcentaje ? 'cobros-input--sufijo' : 'cobros-input--prefijo'}`}>
      {!porcentaje ? <span>S/</span> : null}
      <input
        type="number"
        min={0}
        step={porcentaje ? 0.5 : 0.1}
        placeholder={placeholder}
        disabled={disabled}
        value={mostrado}
        onChange={(e) => {
          if (e.target.value === '') return onChange(null);
          const n = Math.max(0, parseFloat(e.target.value) || 0);
          onChange(porcentaje ? n / 100 : n);
        }}
      />
      {porcentaje ? <span>%</span> : null}
    </div>
  );
}
