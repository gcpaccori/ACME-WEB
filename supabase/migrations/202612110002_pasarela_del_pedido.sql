-- Con que se pago cada pedido, visible para el local y para el cliente.
--
-- orders.pago_pasarela: la pasarela que cobro (izipay, izipay_sdk, culqi, yape_propio),
--   sacada de la tabla payments.
-- orders.pago_metodo: lo que eligio el cliente al pagar (card, yape, yape_directo),
--   sacado de su cotizacion (order_quotes).
--
-- Se guardan en el pedido porque el local y el cliente ya pueden leer sus pedidos,
-- mientras que payments y order_quotes no son suyos. Los llenan dos triggers: uno
-- cuando un pago queda cobrado y otro cuando el pedido pasa a pagado (el que llegue
-- ultimo completa lo que falte). Nunca frenan el cobro: si algo falla, se sigue.

alter table public.orders add column if not exists pago_pasarela text;
alter table public.orders add column if not exists pago_metodo text;

create or replace function public.pasarela_cobrada(p_order_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.provider::text
  from public.payments p
  where p.order_id = p_order_id and coalesce(p.provider::text, '') <> ''
  order by (p.status::text in ('paid', 'captured', 'succeeded', 'approved')) desc,
           p.updated_at desc nulls last
  limit 1
$$;

-- Al pasar el pedido a pagado.
create or replace function public.orders_guardar_pasarela()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.payment_status::text = 'paid' then
    begin
      if new.pago_pasarela is null then
        new.pago_pasarela := coalesce(public.pasarela_cobrada(new.id), new.payment_processing_provider::text);
      end if;
      if new.pago_metodo is null and new.quote_id is not null then
        select q.payment_method::text into new.pago_metodo
        from public.order_quotes q where q.id = new.quote_id;
      end if;
    exception when others then
      raise warning 'orders_guardar_pasarela %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_guardar_pasarela on public.orders;
create trigger orders_guardar_pasarela
  before insert or update of payment_status on public.orders
  for each row execute function public.orders_guardar_pasarela();

-- Al quedar cobrado un pago (por si llega despues que el pedido se marco pagado).
create or replace function public.payments_guardar_pasarela()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.order_id is not null
     and new.status::text in ('paid', 'captured', 'succeeded', 'approved')
     and coalesce(new.provider::text, '') <> '' then
    begin
      update public.orders
        set pago_pasarela = new.provider::text
        where id = new.order_id and pago_pasarela is distinct from new.provider::text;
    exception when others then
      raise warning 'payments_guardar_pasarela %: %', new.order_id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists payments_guardar_pasarela on public.payments;
create trigger payments_guardar_pasarela
  after insert or update of status, provider on public.payments
  for each row execute function public.payments_guardar_pasarela();

-- Pedidos ya pagados.
update public.orders o
  set pago_pasarela = coalesce(public.pasarela_cobrada(o.id), o.payment_processing_provider::text)
  where o.payment_status::text = 'paid' and o.pago_pasarela is null;

update public.orders o
  set pago_metodo = q.payment_method::text
  from public.order_quotes q
  where q.id = o.quote_id and o.payment_status::text = 'paid' and o.pago_metodo is null;
