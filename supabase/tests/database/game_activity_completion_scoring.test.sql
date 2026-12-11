begin;

create extension if not exists pgtap with schema extensions;

select plan(9);

select ok(
  (select prosecdef from pg_proc where oid='private.finalize_word_chain_match(uuid)'::regprocedure),
  'match finalisation runs with controlled server privileges'
);
select ok(
  position('v_p.representation' in pg_get_functiondef('private.finalize_word_chain_match(uuid)'::regprocedure)) > 0,
  'score destination comes from the participant representation snapshot'
);
select ok(
  position('v_p.represented_entity_id' in pg_get_functiondef('private.finalize_word_chain_match(uuid)'::regprocedure)) > 0,
  'score destination entity comes from the participant representation snapshot'
);
select ok(
  position('representation_locked_at is null' in pg_get_functiondef('private.finalize_word_chain_match(uuid)'::regprocedure)) > 0,
  'generic matches refuse scoring unless every representation is locked'
);
select ok(
  position('''game''' in pg_get_functiondef('private.finalize_word_chain_match(uuid)'::regprocedure)) > 0,
  'finalisation uses an allowed score ledger type'
);
select ok(
  position('game_activity_participants' in pg_get_functiondef('private.finalize_word_chain_match(uuid)'::regprocedure)) > 0,
  'generic activity participants are marked completed'
);
select ok(
  position('status=''completed''' in pg_get_functiondef('private.finalize_word_chain_match(uuid)'::regprocedure)) > 0,
  'the parent generic activity is marked completed'
);
select ok(
  has_function_privilege('authenticated','public.finish_word_chain_match(uuid)','EXECUTE'),
  'authenticated participants retain the finish RPC'
);
select ok(
  not has_function_privilege('anon','public.finish_word_chain_match(uuid)','EXECUTE'),
  'anonymous users cannot finish matches'
);

select * from finish();
rollback;
