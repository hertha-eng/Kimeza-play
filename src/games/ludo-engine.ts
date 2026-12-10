export const LUDO_RULE_VERSION = "1.0";
export const LUDO_COLORS = ["red", "green", "yellow", "blue"] as const;
export type LudoColor = (typeof LUDO_COLORS)[number];
export type LudoToken = number; // -1 = base; 0–51 = shared track; 52–57 = home lane
export type LudoFinishMode = "winner_ends" | "continue_for_placements";
export type LudoPlayer = { user_id: string; display_name: string; color: LudoColor; tokens: LudoToken[] };
export type LudoState = {
  version: string;
  players: LudoPlayer[];
  current_player_index: number;
  dice_value: number | null;
  dice_rolled: boolean;
  consecutive_sixes: number;
  finish_mode: LudoFinishMode;
  placements: string[];
  game_over: boolean;
  winner_user_id: string | null;
  last_action: string | null;
};
export const SAFE_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export function createLudoState(
  players: Array<{user_id:string;display_name:string}>,
  firstIndex=0,
  finishMode: LudoFinishMode = "winner_ends",
): LudoState {
  if (players.length < 2 || players.length > 4) throw new Error("Ludo requires 2, 3 or 4 human players.");
  if (!Number.isInteger(firstIndex) || firstIndex < 0 || firstIndex >= players.length) {
    throw new Error("The first player index is invalid.");
  }
  if (new Set(players.map((player) => player.user_id)).size !== players.length) {
    throw new Error("Each Ludo player must have a unique user ID.");
  }
  if (finishMode !== "winner_ends" && finishMode !== "continue_for_placements") {
    throw new Error("The Ludo finish mode is invalid.");
  }

  return {
    version: LUDO_RULE_VERSION,
    players: players.map((p, i) => ({...p, color:LUDO_COLORS[i], tokens:[-1,-1,-1,-1]})),
    current_player_index: firstIndex,
    dice_value:null,
    dice_rolled:false,
    consecutive_sixes:0,
    finish_mode: finishMode,
    placements: [],
    game_over: false,
    winner_user_id:null,
    last_action:null
  };
}

export function globalSquare(playerIndex:number, progress:number):number|null {
  if (progress < 0 || progress > 51) return null;
  return (playerIndex * 13 + progress) % 52;
}

function nextActivePlayerIndex(state: LudoState, fromIndex: number): number {
  for (let offset = 1; offset <= state.players.length; offset += 1) {
    const candidate = (fromIndex + offset) % state.players.length;
    if (!state.placements.includes(state.players[candidate].user_id)) return candidate;
  }
  return fromIndex;
}

export function legalLudoMoves(state:LudoState, roll:number):number[] {
  if (!Number.isInteger(roll) || roll < 1 || roll > 6 || state.game_over) return [];
  const player=state.players[state.current_player_index];
  if (!player || state.placements.includes(player.user_id)) return [];
  return player.tokens.flatMap((position,index)=>{
    if(position===57) return [];
    if(position===-1) return roll===6?[index]:[];
    return position+roll<=57?[index]:[];
  });
}

export function applyLudoMove(state:LudoState, tokenIndex:number):LudoState {
  if(!state.dice_rolled || state.dice_value === null) throw new Error("Roll the dice before moving.");
  const roll=state.dice_value, playerIndex=state.current_player_index;
  const player=state.players[playerIndex];
  if(!player || state.placements.includes(player.user_id)) throw new Error("This player has already finished.");
  if(!legalLudoMoves(state,roll).includes(tokenIndex)) throw new Error("That token cannot make this move.");

  const next: LudoState=JSON.parse(JSON.stringify(state));
  const old=player.tokens[tokenIndex];
  const progress=old===-1?0:old+roll;
  next.players[playerIndex].tokens[tokenIndex]=progress;
  const landed=globalSquare(playerIndex,progress);
  const captured:string[]=[];
  if(landed!==null && !SAFE_SQUARES.has(landed)){
    next.players.forEach((opponent,oi)=>{
      if(oi===playerIndex)return;
      opponent.tokens.forEach((op,ti)=>{
        if(globalSquare(oi,op)===landed){next.players[oi].tokens[ti]=-1;captured.push(opponent.user_id);}
      });
    });
  }

  const playerFinished = next.players[playerIndex].tokens.every((position)=>position===57);
  const extra=roll===6 && next.consecutive_sixes<2;
  next.consecutive_sixes=roll===6?next.consecutive_sixes+1:0;
  next.dice_value=null;
  next.dice_rolled=false;

  if (playerFinished) {
    next.placements.push(player.user_id);
    next.consecutive_sixes=0;

    if (next.finish_mode === "winner_ends") {
      next.winner_user_id=player.user_id;
      next.game_over=true;
    } else if (next.placements.length === next.players.length - 1) {
      const finalPlayer = next.players.find((candidate)=>!next.placements.includes(candidate.user_id));
      if (finalPlayer) next.placements.push(finalPlayer.user_id);
      next.winner_user_id=next.placements[0] ?? null;
      next.game_over=true;
    } else {
      next.current_player_index=nextActivePlayerIndex(next,playerIndex);
    }
  } else if (!extra) {
    next.current_player_index=nextActivePlayerIndex(next,playerIndex);
  }

  next.last_action=JSON.stringify({
    type:"move",
    user_id:player.user_id,
    token:tokenIndex,
    roll,
    captured,
    extra_turn:!playerFinished && extra,
    player_finished:playerFinished,
    placement:playerFinished ? next.placements.indexOf(player.user_id)+1 : null,
    game_over:next.game_over,
  });
  return next;
}

/**
 * Passes the current turn after a roll that produced no legal token moves.
 * A six still grants the player another roll; other results pass to the next active player.
 */
export function passLudoTurn(state: LudoState): LudoState {
  if (!state.dice_rolled || state.dice_value === null) {
    throw new Error("Roll the dice before passing your turn.");
  }

  const roll = state.dice_value;
  if (legalLudoMoves(state, roll).length > 0) {
    throw new Error("You still have a legal move.");
  }

  const player = state.players[state.current_player_index];
  if (!player || state.placements.includes(player.user_id)) {
    throw new Error("This player has already finished.");
  }

  const next: LudoState = {
    ...state,
    dice_value: null,
    dice_rolled: false,
    consecutive_sixes: roll === 6 ? state.consecutive_sixes + 1 : 0,
  };

  const extraTurn = roll === 6;
  if (!extraTurn) next.current_player_index = nextActivePlayerIndex(next, state.current_player_index);

  next.last_action = JSON.stringify({
    type: "no_legal_move",
    user_id: player.user_id,
    roll,
    extra_turn: extraTurn,
  });

  return next;
}

export function rollLudoDice(state:LudoState, random=Math.random):LudoState {
  if(state.game_over) throw new Error("This game has finished.");
  if(state.dice_rolled) throw new Error("Move a token before rolling again.");
  const player = state.players[state.current_player_index];
  if(!player || state.placements.includes(player.user_id)) throw new Error("This player has already finished.");
  const sample = random();
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) throw new Error("The dice random source must return a value from 0 inclusive to 1 exclusive.");
  const value=Math.floor(sample*6)+1;
  const next: LudoState={...state,dice_value:value,dice_rolled:true};
  if(value===6 && state.consecutive_sixes>=2){
    next.dice_value=null;
    next.dice_rolled=false;
    next.consecutive_sixes=0;
    next.current_player_index=nextActivePlayerIndex(state,state.current_player_index);
    next.last_action=JSON.stringify({type:"three_sixes",user_id:player.user_id});
  } else {
    next.last_action=JSON.stringify({type:"roll",user_id:player.user_id,value});
  }
  return next;
}

/**
 * Returns the agreed Kimeza Ludo points for a finishing position.
 * Placements are 1-based. A player who has not earned a placement receives 0.
 */
export function getLudoPlacementPoints(playerCount: number, placement: number | null): number {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 4) {
    throw new Error("Ludo scoring supports 2, 3 or 4 players.");
  }
  if (placement === null) return 0;
  if (!Number.isInteger(placement) || placement < 1 || placement > playerCount) {
    throw new Error("The Ludo placement is invalid.");
  }

  const pointsByPlayerCount: Record<number, number[]> = {
    2: [2, 0],
    3: [3, 2, 0],
    4: [4, 2, 1, 0],
  };
  return pointsByPlayerCount[playerCount][placement - 1];
}
