-- Extend personal game history to include Ludo.
-- Historical records remain attached to the player's account; leaderboard
-- attribution remains exclusively in score_ledger and is not transferred.

create or replace function private.get_my_game_history()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_history jsonb;
begin
  if v_user_id is null then
    raise exception 'Please sign in to view your game history.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'match_id', m.id,
        'game_code', m.game_code,
        'game_name', case
          when m.game_code = 'ludo' then 'Ludo'
          when m.game_code = 'word_chain' then 'Word Chain'
          else m.game_code
        end,
        'title', m.title,
        'created_at', m.created_at,
        'ended_at', m.ended_at,
        'result',
          case
            when m.game_code = 'ludo' and jsonb_typeof(m.game_state -> 'placements') = 'array'
              and jsonb_array_length(m.game_state -> 'placements') > 0 then
                case
                  when m.game_state -> 'placements' ->> 0 = v_user_id::text then 'win'
                  when exists (
                    select 1
                    from jsonb_array_elements_text(m.game_state -> 'placements') as placed(user_id)
                    where placed.user_id = v_user_id::text
                  ) then 'loss'
                  when m.game_state ->> 'winner_user_id' = v_user_id::text then 'win'
                  when m.game_state ->> 'winner_user_id' is null then 'draw'
                  else 'loss'
                end
            when m.game_state ->> 'winner_user_id' is null then 'draw'
            when m.game_state ->> 'winner_user_id' = v_user_id::text then 'win'
            else 'loss'
          end,
        'points', coalesce(my_score.points, 0),
        'score_type', my_score.score_type,
        'representation', mine.representation::text,
        'represented_entity_id', mine.represented_entity_id,
        'destination_scope', my_score.destination_scope::text,
        'opponents', (
          select coalesce(
            jsonb_agg(
              jsonb_build_object(
                'display_name', coalesce(p.display_name, 'Kimeza member')
              )
            ),
            '[]'::jsonb
          )
          from public.match_participants opponent
          left join public.profiles p on p.id = opponent.user_id
          where opponent.match_id = m.id
            and opponent.user_id <> v_user_id
        ),
        'details', case
          when m.game_code = 'ludo' then jsonb_build_object(
            'placements', coalesce(m.game_state -> 'placements', '[]'::jsonb),
            'placement', (
              select p.ordinality::integer
              from jsonb_array_elements_text(coalesce(m.game_state -> 'placements', '[]'::jsonb))
                with ordinality as p(user_id, ordinality)
              where p.user_id = v_user_id::text
              limit 1
            ),
            'finish_mode', m.game_state ->> 'finish_mode',
            'end_reason', m.game_state ->> 'end_reason',
            'completed_at', m.game_state ->> 'completed_at',
            'last_action', m.game_state -> 'last_action'
          )
          else jsonb_build_object(
            'words', coalesce(m.game_state -> 'words', '[]'::jsonb),
            'final_counts', coalesce(m.game_state -> 'final_counts', '{}'::jsonb),
            'end_reason', m.game_state ->> 'end_reason',
            'completed_at', m.game_state ->> 'completed_at'
          )
        end
      )
      order by m.ended_at desc nulls last
    ),
    '[]'::jsonb
  )
  into v_history
  from public.matches m
  join public.match_participants mine
    on mine.match_id = m.id
   and mine.user_id = v_user_id
  left join public.score_ledger my_score
    on my_score.match_id = m.id
   and my_score.player_id = v_user_id
   and my_score.score_type = 'game'
  where m.game_code in ('word_chain', 'ludo')
    and m.status = 'completed';

  return v_history;
end;
$$;

revoke all on function private.get_my_game_history() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.get_my_game_history() to authenticated;

create or replace function public.get_my_game_history()
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.get_my_game_history();
$$;

revoke all on function public.get_my_game_history() from public, anon;
grant execute on function public.get_my_game_history() to authenticated;
