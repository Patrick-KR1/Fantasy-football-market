begin;
set local lock_timeout='3s';
select public.kickx_economy_lock();
alter table kickx_private.shop_items add column currency text not null default 'points' check(currency in('points','golden-ticket'));
alter table kickx_private.shop_purchases add column currency text not null default 'points' check(currency in('points','golden-ticket'));
alter table kickx_private.shop_purchases add column golden_balance_after bigint check(golden_balance_after>=0);
do $$declare n integer;begin
 update kickx_private.shop_items s set currency='golden-ticket',price=v.price from(values
 ('인페르노',20),
 ('로열 크레스트',20),
 ('글레이셜',20),
 ('사쿠라 블룸',20),
 ('네온 시티',20),
 ('정글 바인',20),
 ('보이드 리프트',25),
 ('픽셀 아케이드',25),
 ('챔피언 리본',40),
 ('네온 코어',20),
 ('룬 크리스털',20),
 ('템페스트 크라운',20),
 ('아스트랄 오빗',30),
 ('올림포스',20),
 ('마그마 아레나',20),
 ('스타라이트',20),
 ('스카이 아일랜드',25),
 ('딥 블루',25),
 ('네온 아케이드',25),
 ('캔디 랜드',25),
 ('출석 복구권',1)
 )v(name,price)where s.name=v.name;
 get diagnostics n=row_count;if n<>21 then raise exception 'SHOP_CATALOG_MISMATCH';end if;
end $$;
do $patch$declare src text;patched text;begin
 src:=pg_get_functiondef('public.kickx_engagement_action(text,jsonb)'::regprocedure);
 patched:=replace(src,$old$  select balance into strict bal from public.wallets where user_id=u for update;
  if bal<i.price then raise exception 'INSUFFICIENT_POINTS';end if;
  insert into kickx_private.shop_purchases(user_id,item_id,price,request_id) values(u,i.id,i.price,req);
  insert into kickx_private.cosmetic_inventory(user_id,item_id,quantity) values(u,i.id,1)
   on conflict(user_id,item_id) do update set quantity=kickx_private.cosmetic_inventory.quantity+1;
  bal:=bal-i.price;update public.wallets set balance=bal where user_id=u;
  insert into public.wallet_ledger(user_id,kind,delta,balance_after) values(u,'shop',-i.price,bal);
$old$,$new$  if i.currency='golden-ticket' then
   select golden_tickets into bal from kickx_private.arena_accounts where user_id=u for update;
   if not found or bal<i.price then raise exception 'INSUFFICIENT_GOLDEN_TICKETS';end if;
   bal:=bal-i.price;update kickx_private.arena_accounts set golden_tickets=bal where user_id=u;
  else
   select balance into strict bal from public.wallets where user_id=u for update;
   if bal<i.price then raise exception 'INSUFFICIENT_POINTS';end if;
   bal:=bal-i.price;update public.wallets set balance=bal where user_id=u;
   insert into public.wallet_ledger(user_id,kind,delta,balance_after)values(u,'shop',-i.price,bal);
  end if;
  insert into kickx_private.shop_purchases(user_id,item_id,price,request_id,currency,golden_balance_after)
  values(u,i.id,i.price,req,i.currency,case when i.currency='golden-ticket' then bal end);
  insert into kickx_private.cosmetic_inventory(user_id,item_id,quantity)values(u,i.id,1)
   on conflict(user_id,item_id)do update set quantity=kickx_private.cosmetic_inventory.quantity+1;
$new$);
 if patched=src then raise exception 'SHOP_PURCHASE_DEFINITION_CHANGED';end if;execute patched;
 src:=pg_get_functiondef('public.kickx_engagement()'::regprocedure);
 patched:=replace(src,$old$return jsonb_build_object('day',d,$old$,$new$return jsonb_build_object('goldenTickets',coalesce((select golden_tickets from kickx_private.arena_accounts where user_id=u),0),'day',d,$new$);
 if patched=src then raise exception 'SHOP_BALANCE_DEFINITION_CHANGED';end if;execute patched;
end $patch$;
notify pgrst,'reload schema';
commit;
