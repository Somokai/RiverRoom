import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { io, type Socket } from 'socket.io-client';
import { ArrowLeft, ArrowRight, ArrowUpRight, BarChart3, Bot, Check, CheckCheck, ChevronDown, Copy, Crown, Download, HandCoins, History, LoaderCircle, LockKeyhole, LogOut, MessageSquare, Pause, Play, Plus, ReceiptText, Send, Settings2, ShieldCheck, Smile, Users, Volume2, VolumeX, Wifi, WifiOff, X } from 'lucide-react';
import { api, ApiError, getRoom, submit } from './api';
import { BountyNotice, Brand, Modal, Numeric, PlayerName, TimeBankFields, bountyLabel, ruleSummary, runLabel, signedChips } from './ui';
import { PokerTable } from './Table';
import { CurrentHand } from './HandSummary';
import { Records } from './Records';
import { PlayerStatsDialog } from './PlayerStats';
import { EmojiPicker } from './EmojiPicker';
import { useCountdown } from './clock';
import { useMotionPreference } from './motionPreference';
import { useEmotes } from './emotes';
import { useTurnAlerts } from './turnAlerts';
import { Bell, BellOff } from 'lucide-react';
import { canPremove, resolvePremove, type Premove } from './premoves';
import { chips, handAnte, handGameLabel, handGameVariant, handModifiers, isBombPot, isDoubleBoard, isIndian, isLegacyIndianHand, isOmaha, isPotLimit, money, postflopCapRemaining, presetRaise, rulesGameLabel, supportsSevenDeuce, type Command, type HandRules, type Identity, type RoomView, type RunoutCount } from '../shared/model';

export function Game({ initialRoom, user, onHome, onSessionExpired }: {
  initialRoom: RoomView; user: Identity; onHome: () => void; onSessionExpired: () => void;
}) {
  const [room, setRoom] = useState(initialRoom);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [savingEmoji, setSavingEmoji] = useState(false);
  const [timeOffset, setTimeOffset] = useState(initialRoom.serverTime - Date.now());
  const [panel, setPanel] = useState<'players' | 'chat'>('players');
  const [modal, setModal] = useState<'fund' | 'bot-fund' | 'settings' | 'invite' | 'cashout' | 'close' | 'transfer' | 'ledger' | 'hands' | 'audit' | 'emoji' | 'stats' | null>(null);
  const [amount, setAmount] = useState(initialRoom.settings.bigBlind * 3);
  const [funding, setFunding] = useState(initialRoom.settings.minBuyIn);
  const [botTargetId, setBotTargetId] = useState('');
  const [chat, setChat] = useState('');
  const [draftSettings, setDraftSettings] = useState(initialRoom.settings);
  const [hostTarget, setHostTarget] = useState('');
  const [copied, setCopied] = useState(false);
  const [sound, setSound] = useState(false);
  const [premove, setPremove] = useState<Premove | null>(null);
  const pendingPremove = useRef<Premove | null>(null);
  const changePremove = useCallback((next: Premove | null) => {
    pendingPremove.current = next; setPremove(next);
  }, []);
  const motion = useMotionPreference();
  const sending = useRef(false);
  const expired = useRef(onSessionExpired);
  expired.current = onSessionExpired;
  const lastTurn = useRef('');
  const audio = useRef<AudioContext | null>(null);
  const soundEnabled = useRef(false);
  const currentTurn = useRef('');
  const chatEnd = useRef<HTMLDivElement>(null);
  const requestStates = useRef(new Map(initialRoom.requests.map(request => [request.id, request.status])));
  const emoteSocket = useRef<Socket | null>(null);
  const emotes = useEmotes(initialRoom.id, user.id, timeOffset, emoteSocket, setError);
  const { receive: receiveEmote, clear: clearEmotes } = emotes;
  const acceptRoom = useCallback((next: RoomView) => {
    setRoom(previous => next.id !== previous.id || next.version >= previous.version ? next : previous);
    setTimeOffset(next.serverTime - Date.now());
  }, []);
  useEffect(() => acceptRoom(initialRoom), [initialRoom, acceptRoom]);
  const refresh = useCallback(async () => {
    try { acceptRoom((await getRoom(initialRoom.id, AbortSignal.timeout(5000))).room); }
    catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) expired.current();
      else setError(reason instanceof DOMException && reason.name === 'TimeoutError'
        ? 'Refreshing the table timed out. Please try again.'
        : reason instanceof Error ? reason.message : 'Unable to refresh your table.');
    }
  }, [initialRoom.id, acceptRoom]);
  useEffect(() => {
    const socket = io({ auth: { csrf: user.csrf }, reconnection: true, reconnectionDelay: 800, reconnectionDelayMax: 4000 });
    emoteSocket.current = socket;
    socket.on('connect', () => {
      socket.emit('subscribe', initialRoom.id, (response: { ok: boolean; error?: string }) => {
        setConnected(response.ok);
        if (!response.ok) setError(response.error ?? 'Unable to subscribe to the table.');
      });
    });
    socket.on('room', (next: RoomView) => acceptRoom(next));
    socket.on('emote', receiveEmote);
    socket.on('disconnect', () => { setConnected(false); clearEmotes(); changePremove(null); });
    socket.on('connect_error', (reason: Error) => {
      setConnected(false); changePremove(null);
      if (reason.message === 'Session expired.') expired.current();
    });
    socket.on('server_error', (message: string) => setError(message));
    const interval = setInterval(() => void refresh(), 15000);
    const visibility = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', visibility);
    return () => { emoteSocket.current = null; socket.disconnect(); clearInterval(interval); document.removeEventListener('visibilitychange', visibility); };
  }, [initialRoom.id, user.csrf, acceptRoom, refresh, receiveEmote, clearEmotes, changePremove]);
  useEffect(() => { if (notice) { const timer = setTimeout(() => setNotice(''), 4500); return () => clearTimeout(timer); } }, [notice]);
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [room.events.length, room.events.at(-1)?.id, panel]);
  const hero = room.players.find(player => player.id === user.id)!;
  const isHost = room.hostId === user.id;
  const hand = room.hand;
  const activeHand = !!hand && hand.street !== 'complete';
  const displayedRules = hand?.rules ?? room.nextHandRules;
  const runoutVote = activeHand ? hand.runoutVote : null;
  const displayedAnte = handAnte(displayedRules, room.settings);
  const legacyIndian = !!hand && isLegacyIndianHand(hand);
  const legal = room.legal;
  const capRemaining = postflopCapRemaining(hand, hero.hand);
  const cappedAllIn = capRemaining !== null && capRemaining < hero.stack;
  const turnKey = hand?.actorId === user.id && legal.canAct ? `${hand.id}:${hand.street}:${hand.turnStartedAt}` : '';
  currentTurn.current = turnKey;
  const turnAlerts = useTurnAlerts(connected ? turnKey : '');
  const open = room.status === 'open';
  const pending = room.requests.filter(request => request.status === 'pending');
  const ownRequest = room.requests.find(request => request.playerId === user.id && ['pending', 'approved'].includes(request.status));
  const offeredRebuy = useRef('');
  useEffect(() => {
    if (!connected || !open || !hand || hand.street !== 'complete' || !hero.hand || hand.balanceAfter[hero.id] !== 0 || hero.stack !== 0 ||
      hero.seat === null || hero.sittingOut || !room.settings.allowRebuys || ownRequest || modal || offeredRebuy.current === hand.id) return;
    offeredRebuy.current = hand.id;
    setFunding(Math.min(room.settings.maxBuyIn, Math.max(room.settings.minBuyIn, room.settings.bigBlind * 100)));
    setModal('fund');
  }, [connected, open, hand, hero, room.settings, ownRequest, modal]);
  useEffect(() => {
    for (const request of room.requests) {
      const prior = requestStates.current.get(request.id);
      if (request.playerId === user.id && request.status === 'declined' && (prior === 'pending' || prior === 'approved'))
        setError(`Your ${chips(request.amount)}-chip request was declined or could not be applied. Check the table journal for details.`);
      requestStates.current.set(request.id, request.status);
    }
  }, [room.requests, user.id]);
  const minRaise = Math.min(legal.minRaiseTo, legal.maxRaiseTo);
  const usableAmount = Math.min(legal.maxRaiseTo, Math.max(minRaise, Number.isFinite(amount) ? Math.round(amount) : minRaise));
  const validRaise = Number.isSafeInteger(amount) && amount >= minRaise && amount <= legal.maxRaiseTo;
  const affordableFunding = Math.max(0, room.settings.maxBuyIn - hero.stack);
  const botTarget = room.players.find(player => player.id === botTargetId && player.bot && player.seat !== null);
  const botFundingCap = Math.max(0, room.settings.maxBuyIn - (botTarget?.stack ?? 0));
  const botFundingMin = botTarget?.stack === 0 ? room.settings.minBuyIn : 1;
  const canRefillBot = isHost && !!botTarget && !activeHand && botFundingCap >= botFundingMin &&
    (botTarget.stack > 0 || botTarget.buyIns === 0 || room.settings.allowRebuys) &&
    !room.requests.some(request => request.playerId === botTarget.id && ['pending', 'approved'].includes(request.status));
  const canDeal = room.players.filter(player => player.seat !== null && !player.sittingOut && player.stack > 0).length >= 2;
  useEffect(() => { setAmount(Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, room.settings.bigBlind * 3))); },
    [hand?.id, hand?.street, hand?.currentBet, hero.stack, room.settings.bigBlind, legal.minRaiseTo, legal.maxRaiseTo]);
  const playTurnSound = useCallback(async () => {
    const context = audio.current;
    const key = currentTurn.current;
    if (!soundEnabled.current || !context) return;
    if (context.state === 'running' && (!key || lastTurn.current === key)) return;
    try {
      if (context.state !== 'running') await context.resume();
      if (audio.current !== context || !soundEnabled.current || !key || currentTurn.current !== key ||
        lastTurn.current === key || context.state !== 'running') return;
      const oscillator = context.createOscillator(); const gain = context.createGain();
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.frequency.value = 640; gain.gain.setValueAtTime(0.08, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.22);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(); oscillator.stop(context.currentTime + 0.22);
      lastTurn.current = key;
    } catch {
      if (audio.current !== context || !soundEnabled.current || currentTurn.current !== key) return;
      soundEnabled.current = false; setSound(false);
      setError('Your browser could not play the turn sound. Tap Enable turn sounds to try again.');
    }
  }, []);
  useEffect(() => { if (sound) void playTurnSound(); }, [turnKey, sound, playTurnSound]);
  useEffect(() => {
    const recover = () => {
      if (audio.current?.state !== 'running') void playTurnSound();
    };
    const visible = () => { if (document.visibilityState === 'visible') void playTurnSound(); };
    document.addEventListener('pointerdown', recover);
    document.addEventListener('keydown', recover);
    document.addEventListener('visibilitychange', visible);
    return () => {
      document.removeEventListener('pointerdown', recover);
      document.removeEventListener('keydown', recover);
      document.removeEventListener('visibilitychange', visible);
      const context = audio.current;
      audio.current = null; soundEnabled.current = false;
      if (context) {
        context.onstatechange = null;
        void context.close().catch(reason => console.error('Unable to close turn audio:', reason));
      }
    };
  }, [playTurnSound]);

  const command = useCallback(async (value: Command): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true; setBusy(true); setError('');
    try { acceptRoom((await submit(room, value)).room); return true; }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your action could not be submitted.');
      if (reason instanceof ApiError && reason.status === 401) expired.current();
      else await refresh();
      return false;
    } finally { sending.current = false; setBusy(false); }
  }, [room, acceptRoom, refresh]);
  useEffect(() => {
    const pending = pendingPremove.current;
    if (!pending) return;
    const action = resolvePremove(pending, room, connected);
    if (action === 'cancel') changePremove(null);
    else if (action !== 'wait' && !busy && !sending.current) {
      changePremove(null);
      void command({ type: 'act', action });
    }
  }, [room, connected, busy, premove, command, changePremove]);
  const doAct = (action: 'fold' | 'check' | 'call' | 'raise', raise?: number) => {
    changePremove(null);
    void command({ type: 'act', action, ...(raise !== undefined ? { amount: raise } : {}) });
  };
  const revealCards = useCallback((handId: string, cardIndexes: number[]) => {
    void command({ type: 'reveal', handId, cardIndexes });
  }, [command]);
  const chooseEmoji = useCallback(async (emoji: string | null): Promise<boolean> => {
    if (sending.current) return false;
    setModal(null); setNotice(''); setSavingEmoji(true);
    try {
      const ok = await command({ type: 'emoji', emoji });
      if (ok) setNotice(emoji ? 'Table emoji updated.' : 'Table emoji removed.');
      return ok;
    } finally { setSavingEmoji(false); }
  }, [command]);
  const closeEmoji = useCallback(() => { if (!sending.current) setModal(null); }, []);
  function openFunding() {
    setFunding(Math.min(affordableFunding, hero.stack === 0 ? Math.max(room.settings.minBuyIn, room.settings.bigBlind * 100) : room.settings.bigBlind * 20));
    setModal('fund');
  }
  function openBotFunding(playerId: string) {
    const player = room.players.find(item => item.id === playerId);
    if (!isHost || !player?.bot || player.seat === null) return;
    setBotTargetId(playerId);
    setFunding(Math.min(room.settings.maxBuyIn - player.stack,
      player.stack === 0 ? Math.max(room.settings.minBuyIn, room.settings.bigBlind * 100) : room.settings.bigBlind * 20));
    setModal('bot-fund');
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(true); setNotice('Copied to clipboard.'); }
    catch { setError('Clipboard unavailable. Select the invite code and copy it manually.'); }
  }
  const addBot = () => void command({ type: 'add_bot' });
  const disable = busy || !connected || !open;
  const premoveAvailable = !disable && !legal.canAct && canPremove(room);
  const openEmoji = useCallback(() => { setError(''); setModal('emoji'); }, []);
  function soundToggle() {
    if (soundEnabled.current) {
      soundEnabled.current = false; setSound(false);
      return;
    }
    try {
      const context = audio.current ??= new AudioContext();
      context.onstatechange = () => { if (context.state === 'running') void playTurnSound(); };
      soundEnabled.current = true; setSound(true);
      void context.resume().then(() => playTurnSound()).catch(() => {
        if (audio.current !== context || !soundEnabled.current) return;
        soundEnabled.current = false; setSound(false);
        setError('Your browser could not enable sound. Tap Enable turn sounds to try again.');
      });
    } catch {
      soundEnabled.current = false; setSound(false);
      setError('Your browser could not enable sound. Tap Enable turn sounds to try again.');
    }
  }
  const cashValue = hero.stack * room.settings.chipValueCents;
  const errorBanner = error && <div className="error-banner" role="alert"><span>{error}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>;

  return <div className="game-shell">
    <header className="game-nav"><button className="brand-link" aria-label="Back to your sessions" onClick={onHome}><Brand compact /></button>
      <div className="game-nav-center"><span className={`connection-dot ${connected ? '' : 'disconnected'}`} />{connected ? 'LIVE TABLE' : 'RECONNECTING'}</div>
      <div className="nav-right"><button className={`icon-button ${sound ? 'sound-enabled' : ''}`} aria-label={sound ? 'Mute turn sounds' : 'Enable turn sounds'} onClick={soundToggle}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
        {open ? <button type="button" className="profile-chip profile-emoji-button" aria-label="Choose table emoji" aria-haspopup="dialog"
          title="Choose table emoji" aria-disabled={disable} onClick={() => { if (!disable) openEmoji(); }}>
          <span className="avatar small-avatar">{user.name.slice(0, 1).toUpperCase()}</span><PlayerName player={hero} />{!hero.emoji && <Smile size={17} />}</button>
          : <span className="profile-chip"><span className="avatar small-avatar">{user.name.slice(0, 1).toUpperCase()}</span><PlayerName player={hero} /></span>}
        <button className="text-button lobby-link" onClick={onHome}><ArrowLeft size={16} /> Lobby</button></div></header>
    <main className="game-main">
      <div className="table-title-row"><div><span className="eyebrow">{open ? 'PRIVATE CASH TABLE' : 'COMPLETED SESSION'} <span className="muted">/</span> {(hand ? handGameLabel(hand) : rulesGameLabel(displayedRules)).toUpperCase()}</span><h1>{room.name}{isHost && <span className="host-label"><Crown size={12} /> HOST</span>}</h1></div>
        <div className="table-title-actions"><button className="button button-small button-outline" onClick={() => { setCopied(false); setModal('invite'); }}><Users size={15} /> Invite friends</button>
          {isHost && open && <button className="button button-small button-outline" aria-label="House rules" onClick={() => { setDraftSettings({ ...room.settings, ...room.pendingBlinds }); setModal('settings'); }}><Settings2 size={16} /><span className="label-hide-mobile">House rules</span></button>}</div></div>
      {errorBanner}
      {motion.error && <div className="error-banner" role="alert">{motion.error}</div>}
      {turnAlerts.error && <div className="error-banner" role="alert">{turnAlerts.error}</div>}
      {!connected && <div className="connection-banner"><WifiOff size={15} /> Reconnecting to the table. Your chips are saved; actions are locked until the live connection returns.</div>}
      {room.endAfterHand && <div className="info-banner">This is the final hand. All stacks will be cashed out when it finishes.</div>}
      {ownRequest && <div className="info-banner"><HandCoins size={16} /> {chips(ownRequest.amount)} chips {ownRequest.status === 'approved' ? 'approved; they will arrive after this hand.' : 'requested. Waiting for host approval.'}</div>}
      <div className="game-columns"><section className="table-column">
        <div className="table-meta"><span><span className="tiny-dot" /> {room.players.filter(player => player.seat !== null).length}/{room.settings.maxSeats} seated</span>
          {isBombPot(displayedRules) || legacyIndian
            ? <span>{isBombPot(displayedRules) ? 'Bomb ante' : 'Ante'} <b>{chips(displayedAnte)}</b> / No blinds</span>
            : <span>Blinds <b>{chips(room.settings.smallBlind)} / {chips(room.settings.bigBlind)}</b>{displayedAnte > 0 && <> <span className="middot">/</span> Ante {chips(displayedAnte)}</>}</span>}
          <span>Hand <b>#{room.handNumber.toString().padStart(3, '0')}</b></span></div>
        <PokerTable room={room} timeOffset={timeOffset} onChooseEmoji={open ? openEmoji : undefined} emojiDisabled={disable}
          live={connected} animations={motion.enabled} onReveal={revealCards} revealDisabled={busy || !connected}
          onRabbit={handId => void command({ type: 'rabbit', handId })} rabbitDisabled={busy || !connected}
          emotes={emotes.active} mutedEmotes={emotes.muted} onEmote={emotes.send} onToggleMute={emotes.toggleMute}
          emoteDisabled={!connected || !open} emoteSending={emotes.sending} emoteCooldownUntil={emotes.cooldownUntil} emoteError={emotes.error} />
        <div className={`action-console ${connected && legal.canAct && !runoutVote ? 'your-turn' : ''}`}>
          <div className="action-heading"><span role="status" aria-live="polite" className={`turn-heading ${legal.canAct && !runoutVote ? 'positive' : ''}`}>{!open ? 'SESSION COMPLETE' : runoutVote ? 'RUNOUT CONSENT' : room.paused ? 'THE TABLE IS PAUSED' : legal.canAct ? 'YOUR MOVE' : activeHand ? `WAITING FOR ${room.players.find(player => player.id === hand.actorId)?.name.toUpperCase() ?? 'THE TABLE'}` : 'BETWEEN HANDS'}</span>
            {activeHand && hero.hand && !hero.hand.folded ? <CurrentHand room={room} /> : <span className="muted">{!open ? 'Your final results are in the ledger.' : runoutVote ? room.paused ? 'Decision paused; submitted choices are saved.' : 'Betting is over. Decide before the cards run out.'
              : activeHand ? legal.canAct ? `${chips(legal.callAmount)} to call` : hero.sittingOut ? 'You will sit out the next hand.' : 'A little patience. A good hand is worth it.' : room.nextHandAt && !room.paused && canDeal ? <NextDealClock deadline={room.nextHandAt} timeOffset={timeOffset} /> : 'Ready when you are.'}</span>}</div>
          {runoutVote && hand ? <RunoutDecision room={room} hand={hand} timeOffset={timeOffset} disabled={disable} error={error}
            choose={count => command({ type: 'runouts', handId: hand.id, count })} /> : activeHand ? <>
            {(isIndian(hand.rules) || isOmaha(hand.rules) || isBombPot(hand.rules) || isDoubleBoard(hand.rules)) && <p className="variant-guidance">
              {legacyIndian ? 'This saved one-card Indian hand finishes under its original rules. New Indian deals use two cards and normal Hold\u2019em betting.' : <>
                {isIndian(hand.rules) && <>Your {isOmaha(hand.rules) ? 'four' : 'two'} cards are intentionally hidden from you, not a connection problem. Everyone else's cards are visible.
                  {' '}{hero.hand?.folded ? 'You folded, so your own cards are now revealed to you.' : 'Your own cards are revealed when you fold or the hand ends.'}{' '}</>}
                {isOmaha(hand.rules) && <><b>Exactly 2 + 3:</b> use exactly two of your four hole cards and three from one board.{' '}</>}
                {isBombPot(hand.rules) && <>The {isDoubleBoard(hand.rules) ? 'two flops are' : 'flop is'} dealt immediately after the bomb ante; no preflop betting or blinds.{' '}</>}
                {isDoubleBoard(hand.rules) && 'Each board awards its own share.'}
              </>}
            </p>}
            <div className="bet-sizing"><div className="presets" role="group" aria-label="Bet sizing presets"><span className="preset-label">POT</span>{[0.5, 0.75, 1].map((fraction, index) => <button key={fraction} aria-label={['Half pot', 'Three-quarter pot', 'Full pot'][index]}
              disabled={disable || !legal.canRaise} className="preset-button" onClick={() => setAmount(presetRaise(legal, hero.hand?.streetBet ?? 0, room.settings.bigBlind, { pot: fraction }))}>{['\u00bd', '\u00be', '1\u00d7'][index]}</button>)}
              {hand.street === 'preflop' && <><span className="preset-divider" /><span className="preset-label">BB</span>{[2, 2.5, 3, 4].map(multiplier => <button key={multiplier} disabled={disable || !legal.canRaise} className={`preset-button ${amount === multiplier * room.settings.bigBlind ? 'preset-selected' : ''}`}
                aria-label={`${multiplier} times big blind`} onClick={() => setAmount(presetRaise(legal, hero.hand?.streetBet ?? 0, room.settings.bigBlind, { bb: multiplier }))}>{multiplier}&times;</button>)}</>}</div>
              <label className="raise-input"><span>{hand.currentBet === 0 ? 'BET' : 'RAISE TO'}</span><input aria-label="Raise-to amount" aria-invalid={legal.canRaise && !validRaise} aria-describedby="betting-limits"
                type="number" inputMode="numeric" min={minRaise} max={legal.maxRaiseTo} step={1} value={Number.isFinite(amount) ? amount : ''} disabled={disable || !legal.canRaise} onChange={event => setAmount(event.target.value === '' ? Number.NaN : Number(event.target.value))} /></label></div>
            <input className="bet-slider" aria-label="Raise amount slider" type="range" min={minRaise || 0} max={Math.max(minRaise, legal.maxRaiseTo)} value={usableAmount || 0} step={1} disabled={disable || !legal.canRaise} onChange={event => setAmount(Number(event.target.value))} />
            <div className="action-buttons"><button className="button button-fold" disabled={disable || !legal.canAct} onClick={() => doAct('fold')}>Fold</button>
              <button className="button button-call" disabled={disable || !legal.canAct} onClick={() => doAct(legal.canCheck ? 'check' : 'call')}>{legal.canCheck ? <><CheckCheck size={18} /> Check</> : <>Call <strong>{chips(legal.callAmount)}</strong>{legal.callAmount > 0 && (legal.callAmount === hero.stack || legal.callAmount === capRemaining) && <small>{cappedAllIn ? 'CAPPED' : 'ALL IN'}</small>}</>}</button>
              <button className="button button-raise" disabled={disable || !legal.canRaise || !validRaise} onClick={() => { if (validRaise) doAct('raise', amount); }}>{hand.currentBet === 0 ? 'Bet' : 'Raise to'} <strong>{validRaise ? chips(amount) : '—'}</strong><ArrowUpRight size={17} /></button>
              <button className="button button-allin" disabled={disable || !legal.canAct || !legal.canAllIn}
                aria-describedby="betting-limits" onClick={() => legal.allInTo <= (hero.hand?.streetBet ?? 0) + legal.callAmount ? doAct('call') : doAct('raise', legal.allInTo)}>{cappedAllIn ? 'Bet cap' : 'All in'}</button></div>
            <p className="sizing-note" id="betting-limits">{legal.canRaise && !validRaise && <span className="negative">Enter a whole-chip total from {chips(minRaise)} to {chips(legal.maxRaiseTo)}. </span>}
              Amounts are total bets for this street. Pot presets include the call{hand.street === 'preflop' && '; BB presets are available before the flop'}. All sizing controls respect the server's legal limits.
              {legal.bettingLimit === 'pot_limit' && <span className="limit-explanation">Pot-limit raise-to cap: <b>{chips(legal.maxRaiseTo)}</b> (pot cap {chips(legal.potLimitTo ?? legal.maxRaiseTo)}, including the call).
                {legal.canAct && !legal.canAllIn && legal.allInTo > legal.maxRaiseTo && <> Your {cappedAllIn ? 'cap-limited' : 'full-stack'} total is {chips(legal.allInTo)}; {cappedAllIn ? 'Bet cap' : 'All in'} is unavailable above the pot limit.</>}
                {hand.street === 'preflop' && ' Short preflop blinds count as nominal full blinds when calculating the pot limit.'}</span>}
              {!!hand.rules.postflopCap && <span className="limit-explanation">Post-flop cap: <b>{chips(hand.rules.postflopCap)} per player</b>.
                {capRemaining === null ? ' Starts on the flop.' : ` ${chips(capRemaining)} remaining for you across the flop, turn, and river.`}
                {' '}Antes, blinds, and preflop bets do not count. Reaching the cap ends your betting, not your hand; unused stack chips stay yours.</span>}</p>
          </> : <div className="between-actions">{open ? <>
            {hand && hero.seat !== null && !room.paused && <button className="button button-outline" disabled={disable}
              onClick={() => void command({ type: 'pause', value: true })}><Pause size={17} /> Pause before next hand</button>}
            {room.paused && <p className="form-note">The next hand is on hold. The host can resume the table.</p>}
            {isHost && <button className="button button-gold" disabled={disable || !canDeal || room.paused} onClick={() => void command({ type: 'deal' })}><Play size={17} /> {room.handNumber ? 'Deal next hand' : 'Deal first hand'}</button>}
            {hero.seat === null ? <button className="button button-outline" disabled={disable} onClick={() => {
              setBusy(true); void api<{ room: RoomView }>('/rooms/join', { code: room.code, commandId: crypto.randomUUID() }).then(result => acceptRoom(result.room)).catch(reason => setError(reason.message)).finally(() => setBusy(false));
            }}>Take a seat again <Plus size={17} /></button> : <button className="button button-outline" disabled={disable || !!ownRequest || affordableFunding <= 0 || (hero.stack === 0 && hero.buyIns > 0 && !room.settings.allowRebuys)} onClick={openFunding}><HandCoins size={18} /> {hero.stack === 0 ? hero.buyIns ? 'Rebuy chips' : 'Buy in' : 'Add chips'}</button>}
            {isHost && room.players.filter(player => player.seat !== null).length < room.settings.maxSeats && <button className="button button-outline" disabled={disable} onClick={addBot}><Bot size={18} /> Add practice bot</button>}
          </> : <><button className="button button-gold" onClick={() => setModal('ledger')}><ReceiptText size={18} /> View final ledger</button><button className="button button-outline" onClick={onHome}>Back to sessions <ArrowRight size={17} /></button></>}</div>}
          <fieldset className="premove-controls" aria-label="Premoves for this street" aria-describedby="premove-help">
            <span className="premove-label">Premoves</span>
            {(['check_fold', 'check'] as const).map(action => <label key={action}
              title={action === 'check_fold' ? 'Check if free; otherwise fold on your next turn.' : 'Check on your next turn; cancel if facing a bet.'}>
              <input type="checkbox" checked={premove?.action === action}
                disabled={!premoveAvailable || (action === 'check' && legal.toCall > 0)}
                onChange={event => {
                  if (!event.currentTarget.checked) changePremove(null);
                  else if (hand && premoveAvailable) changePremove({ action, roomId: room.id, handId: hand.id, street: hand.street, youId: room.youId });
                }} />
              {action === 'check_fold' ? 'Check/Fold' : 'Check'}</label>)}
            <span id="premove-help" hidden>Check/Fold checks if free; otherwise folds. Check cancels when facing a bet. Uncheck to cancel.</span>
          </fieldset>
        </div>
        {hand?.bounty && <BountyNotice bounty={hand.bounty} room={room} />}
        <div className="table-footer"><span><ShieldCheck size={13} /> Server-dealt. Privately held. Every chip recorded.</span><div>
          <label className="motion-preference">Animations <select aria-label="Table animations" value={motion.setting}
            onChange={event => {
              const value = event.currentTarget.value;
              if (value === 'system' || value === 'on' || value === 'off') motion.change(value);
            }}><option value="system">Follow system</option><option value="on">On</option><option value="off">Off</option></select></label>
          {open && hero.seat !== null && <button className="text-button" disabled={disable} onClick={() => void command({ type: 'sit_out', value: !hero.sittingOut })}>{hero.sittingOut ? <Play size={14} /> : <Pause size={14} />}{hero.sittingOut ? 'Sit back in' : 'Sit out'}</button>}
          {isHost && open && <button className="text-button" disabled={disable} onClick={() => void command({ type: 'pause', value: !room.paused })}>{room.paused ? 'Resume table' : 'Pause table'}</button>}</div></div>
        <div className="turn-alert-controls">
          <button type="button" className="text-button" aria-pressed={turnAlerts.enabled} disabled={turnAlerts.requesting}
            onClick={() => void turnAlerts.toggle()}>{turnAlerts.enabled ? <Bell size={16} /> : <BellOff size={16} />}
            {turnAlerts.requesting ? 'Requesting permission...' : turnAlerts.enabled ? 'Disable desktop turn notifications' : 'Enable desktop turn notifications'}</button>
          <span>Sound: {sound ? 'on' : 'off'} · Tab alerts are automatic.</span>
        </div>
        <NextHandPanel room={room} disabled={disable} error={error} save={async rules => {
          const ok = await command({ type: 'next_hand', rules });
          if (ok) setNotice('Next-hand rules saved. This selection stays until changed; any current hand is unchanged.');
          return ok;
        }} />
      </section>
      <aside className="game-sidebar">
        <section className="bankroll-card"><div className="bankroll-title"><span>YOUR SESSION</span><span>{money(room.settings.chipValueCents, room.settings.currency)} / chip</span></div>
          <div className="bankroll-main"><div><small>AT THE TABLE</small><strong>{chips(hero.stack)}<span> chips</span></strong><span className="muted">{money(cashValue, room.settings.currency)} recorded value</span></div>
            <span className={`net-badge ${hero.net >= 0 ? 'positive' : 'negative'}`}>{signedChips(hero.net)}<small>TOTAL P/L*</small></span></div>
          <div className="bankroll-details"><span>Buy-ins <b>{chips(hero.buyIns)}</b></span><span>Cashed out <b>{chips(hero.cashOuts)}</b></span><span>In this pot <b>{activeHand ? chips(hero.hand?.committed ?? 0) : '0'}</b></span>
            <span>Chip P/L <b className={hero.chipNet >= 0 ? 'positive' : 'negative'}>{signedChips(hero.chipNet)}</b></span>
            <span>{bountyLabel(hero.bountyNet)} <b className={hero.bountyNet >= 0 ? 'positive' : 'negative'}>{chips(Math.abs(hero.bountyNet))} eq.</b></span></div>
          <p className="balance-note">*Chip P/L plus off-table bounty balance ({money(Math.abs(hero.bountyNet) * room.settings.chipValueCents, room.settings.currency)} {hero.bountyNet < 0 ? 'owed' : 'receivable'}).
            {' '}Automatic bounty chip payments are already in Chip P/L. The separate balance is only unpaid remainders or legacy obligations.</p>
          <div className="bankroll-actions"><button className="button button-small button-outline" disabled={disable || hero.seat === null || !!ownRequest || affordableFunding <= 0 || (hero.stack === 0 && hero.buyIns > 0 && !room.settings.allowRebuys)} onClick={openFunding}><Plus size={15} /> Add / rebuy</button>
            <button className="button button-small button-outline" disabled={disable || activeHand || hero.seat === null} onClick={() => setModal('cashout')}><LogOut size={14} /> Cash out</button></div></section>
        {isHost && pending.length > 0 && <section className="approvals"><div className="section-heading"><h3>Chip requests</h3><span className="count-badge">{pending.length}</span></div>
          {pending.map(request => <div key={request.id} className="approval-row"><div><strong>{room.players.find(player => player.id === request.playerId)?.name}</strong><small>{chips(request.amount)} chips / {money(request.amount * room.settings.chipValueCents, room.settings.currency)} / {request.kind.replaceAll('_', ' ')}</small></div>
            <button className="icon-button approve-button" aria-label={`Approve ${room.players.find(player => player.id === request.playerId)?.name}`} disabled={disable} onClick={() => void command({ type: 'approve', requestId: request.id, approve: true })}><Check size={17} /></button>
            <button className="icon-button" aria-label="Decline request" disabled={disable} onClick={() => void command({ type: 'approve', requestId: request.id, approve: false })}><X size={16} /></button></div>)}
          <p className="form-note">Approval records the funding. No money is transferred.</p></section>}
        <section className="table-panel"><nav className="panel-tabs"><button className={panel === 'players' ? 'tab-active' : ''} onClick={() => setPanel('players')}><Users size={16} /> Players</button>
          <button className={panel === 'chat' ? 'tab-active' : ''} onClick={() => setPanel('chat')}><MessageSquare size={16} /> Table talk</button></nav>
          {panel === 'players' ? <div className="player-list">{room.players.map(player => <div className={`player-row ${player.id === user.id ? 'player-row-you' : ''}`} key={player.id}>
            <span className="avatar list-avatar">{player.bot ? <Bot size={16} /> : player.name.slice(0, 1).toUpperCase()}</span>
            <div className="player-details"><strong><PlayerName player={player} />{player.id === room.hostId && <Crown size={11} />}{player.id === user.id && <small>YOU</small>}</strong><span><i className={`connection-dot ${player.connected ? '' : 'disconnected'}`} />{player.bot ? 'Virtual bot' : player.seat === null ? 'Cashed out' : player.sittingOut ? 'Sitting out' : player.connected ? 'Connected' : 'Away'}</span>
              {(room.settings.timeBankSeconds > 0 || (hand?.clock.timeBankSeconds ?? 0) > 0 || player.timeBankMs > 0) &&
                <PlayerTimeBank name={player.name} balanceMs={player.timeBankMs} timeOffset={timeOffset}
                  deadline={!room.paused && hand?.actorId === player.id ? hand.deadline : null} />}
              {isHost && player.bot && player.seat !== null && open && <button className="text-button bot-refill" aria-label={`Refill ${player.name} with virtual chips`}
                disabled={disable || activeHand || player.stack >= room.settings.maxBuyIn || (player.stack === 0 && player.buyIns > 0 && !room.settings.allowRebuys) ||
                  room.requests.some(request => request.playerId === player.id && ['pending', 'approved'].includes(request.status))}
                onClick={() => openBotFunding(player.id)}><Plus size={11} /> Refill virtual chips</button>}</div>
            <div className="player-money"><strong>{chips(player.stack)}</strong><small className={player.chipNet >= 0 ? 'positive' : 'negative'}>Chip P/L {signedChips(player.chipNet)}</small>
              <small className={player.bountyNet < 0 ? 'negative' : 'muted'}>{bountyLabel(player.bountyNet)} {chips(Math.abs(player.bountyNet))} eq.</small>
              <small className={player.net >= 0 ? 'positive' : 'negative'}>Total {signedChips(player.net)}</small></div>
            {isHost && player.bot && player.seat !== null && !activeHand && open && <button className="icon-button remove-bot" aria-label={`Remove ${player.name}`} disabled={disable} onClick={() => void command({ type: 'remove_bot', playerId: player.id })}><X size={13} /></button>}
          </div>)}{room.players.some(player => player.bot && player.seat !== null) && <p className="form-note">Practice chips are virtual. {isHost && 'Refill bots between hands. '}Sit out to watch two or more funded bots; sit back in to play.</p>}</div> : <><div className="chat-log" aria-live="polite" aria-relevant="additions">{room.events.map(event => <div key={event.id} className={`chat-event ${event.kind === 'chat' ? 'chat-message' : ''} ${event.actorId === user.id ? 'own-message' : ''}`}>
            <time>{new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><p>{event.message}</p></div>)}<div ref={chatEnd} /></div>
            <form className="chat-form" onSubmit={event => { event.preventDefault(); if (chat.trim()) void command({ type: 'chat', message: chat }).then(ok => { if (ok) setChat(''); }); }}>
              <input aria-label="Message the table" placeholder="Say something to the table..." maxLength={240} value={chat} onChange={event => setChat(event.target.value)} disabled={!open} /><button aria-label="Send message" disabled={disable || !chat.trim()}><Send size={17} /></button></form></>}
        </section>
        <section className="session-tools"><span className="eyebrow">THE PAPER TRAIL</span>
          <button aria-label="My stats" onClick={() => setModal('stats')}><BarChart3 size={17} /><span>My stats<small>Advanced stats, visible only to you</small></span><LockKeyhole size={16} /></button>
          <button onClick={() => setModal('ledger')}><ReceiptText size={17} /><span>Session ledger<small>Buy-ins, cash-outs &amp; net results</small></span><ArrowUpRight size={16} /></button>
          <button onClick={() => setModal('hands')}><History size={17} /><span>Hand history<small>Every completed hand</small></span><ArrowUpRight size={16} /></button>
          <button onClick={() => setModal('audit')}><ShieldCheck size={17} /><span>Full audit journal<small>Hash-linked, exportable records</small></span><ArrowUpRight size={16} /></button></section>
        <div className="sidebar-note">A home game, not a payment service.<br />Settle recorded balances outside the app.</div>
      </aside></div>
    </main>
    {(savingEmoji || notice) && <div className="toast" role="status">
      {savingEmoji ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}
      {savingEmoji ? 'Saving emoji...' : notice}</div>}
    {modal === 'emoji' && <EmojiPicker value={hero.emoji} disabled={disable}
      error={error || (!open ? 'This session is closed.' : !connected ? 'Reconnect to change your table emoji.' : '')}
      close={closeEmoji} choose={chooseEmoji} />}
    {(modal === 'ledger' || modal === 'hands' || modal === 'audit') && <Records room={room} tab={modal} close={() => setModal(null)} />}
    {modal === 'stats' && <PlayerStatsDialog key={user.id} userId={user.id} close={() => setModal(null)} onSessionExpired={onSessionExpired}
      refreshKey={hand?.street === 'complete' ? hand.id : undefined} />}
    {modal && !['ledger', 'hands', 'audit', 'emoji', 'stats'].includes(modal) && <Modal
      title={{ fund: hero.stack === 0 ? hero.buyIns ? 'Back in the game.' : 'Bring your chips.' : 'A little more room to play.', 'bot-fund': 'Refill virtual practice chips.', settings: 'Your house. Your rules.', invite: 'Save a seat for your people.', cashout: 'Call it a night?', close: 'Wrap up this session?', transfer: 'Pass the host button.' }[modal as 'fund' | 'bot-fund' | 'settings' | 'invite' | 'cashout' | 'close' | 'transfer']}
      close={() => { if (!busy) setModal(null); }}>
      {errorBanner}
      {modal === 'fund' && <form onSubmit={event => { event.preventDefault(); void command({ type: 'fund', amount: funding }).then(ok => { if (ok) { setModal(null); setNotice(isHost ? activeHand ? 'Funding approved for after this hand.' : 'Your chips have arrived.' : 'Funding request sent to the host.'); } }); }}>
        {!activeHand && hero.stack === 0 && hero.buyIns > 0 && <div className="info-banner">
          You are out of chips. Request a rebuy or sit out. Automatic deals allow 30 seconds after a bust or showdown.
          {' '}Use Pause before next hand if you need more time; only the host resumes play.</div>}
        <p className="form-note">{isHost ? 'Your funding is approved automatically.' : 'The host must approve your request.'} {activeHand ? 'New chips enter play after this hand ends.' : 'Approved chips are available immediately.'}</p>
        <Numeric label="Chips to add" value={funding} onChange={setFunding} min={hero.stack === 0 ? room.settings.minBuyIn : 1} max={affordableFunding} />
        <div className="funding-presets">{[20, 50, 100].map(bb => <button type="button" className="preset-button" key={bb} disabled={room.settings.bigBlind * bb > affordableFunding || (hero.stack === 0 && room.settings.bigBlind * bb < room.settings.minBuyIn)} onClick={() => setFunding(room.settings.bigBlind * bb)}>{bb} BB</button>)}</div>
        <div className="funding-total"><span>Recorded amount</span><strong>{money((Number.isFinite(funding) ? funding : 0) * room.settings.chipValueCents, room.settings.currency)}</strong><small>No payment is collected by the app.</small></div>
        <button className="button button-gold full-width" disabled={disable || !Number.isInteger(funding)}><HandCoins size={18} />{isHost ? 'Add chips to my session' : 'Request host approval'}</button>
        {!activeHand && hero.stack === 0 && hero.buyIns > 0 && <div className="form-actions">
          <button type="button" className="button button-outline" disabled={disable} onClick={() => {
            void command({ type: 'sit_out', value: true }).then(ok => { if (ok) setModal(null); });
          }}>Sit out instead</button>
          {!room.paused && <button type="button" className="button button-outline" disabled={disable} onClick={() => {
            void command({ type: 'pause', value: true }).then(ok => { if (ok) setModal(null); });
          }}>Pause before next hand</button>}
        </div>}</form>}
      {modal === 'bot-fund' && <form onSubmit={event => {
        event.preventDefault();
        if (!botTarget || !canRefillBot || !Number.isSafeInteger(funding) || funding < botFundingMin || funding > botFundingCap) return;
        void command({ type: 'fund_bot', playerId: botTarget.id, amount: funding }).then(ok => {
          if (ok) { setModal(null); setNotice(`Virtual chips added to ${botTarget.name} and recorded in the ledger.`); }
        });
      }}>
        <p><b>{botTarget?.name ?? 'This bot'}</b> has {chips(botTarget?.stack ?? 0)} virtual chips. This refill records a {botTarget?.stack === 0 ? 'rebuy' : 'virtual add-on'} in the session ledger and audit journal.</p>
        <p className="form-note">Host-only, between hands. Normal buy-in limits and rebuy rules apply. No real money, payments, or prizes are involved.</p>
        {activeHand && <div className="info-banner">Wait for the current hand to finish before refilling a bot.</div>}
        <Numeric label="Virtual chips to add" value={funding} onChange={setFunding} min={botFundingMin} max={botFundingCap} />
        <div className="funding-total"><span>Virtual practice funding</span><strong>{chips(Number.isFinite(funding) ? funding : 0)} chips</strong><small>Every refill is recorded; no chips are added automatically.</small></div>
        <button className="button button-gold full-width" disabled={disable || !canRefillBot || !Number.isSafeInteger(funding) || funding < botFundingMin || funding > botFundingCap}><Bot size={18} /> Confirm virtual refill</button>
      </form>}
      {modal === 'invite' && <><p className="form-note">Share this invite with people you want at your table. They create a player profile and request their own buy-in.</p>
        <div className="invite-code">{room.code}</div><button className="button button-gold full-width" onClick={() => void copy(`${location.origin}/?join=${room.code}`)}>{copied ? <Check size={17} /> : <Copy size={17} />}{copied ? 'Invite copied' : 'Copy invite link'}</button>
        <button className="text-button center-button" onClick={() => void copy(room.code)}>Copy just the code</button></>}
      {modal === 'cashout' && <><p>You will cash out <b>{chips(hero.stack)} chips</b> ({money(cashValue, room.settings.currency)} recorded value) and release your seat. Your complete session history stays available.</p>
        <p className="form-note">The ledger records a cash-out; it does not send a payment. You can rejoin with the same invite code.</p>
        <p className="form-note">{bountyLabel(hero.bountyNet)}: {chips(Math.abs(hero.bountyNet))} chips equivalent. This separate balance is not included in your cash-out and is not marked paid.</p>
        <button className="button button-gold full-width" disabled={disable || activeHand} onClick={() => void command({ type: 'cash_out' }).then(ok => { if (ok) setModal(null); })}>Confirm cash-out <LogOut size={17} /></button></>}
      {modal === 'close' && <><p>{activeHand ? 'The current hand will finish normally. Then' : 'Immediately,'} all remaining stacks will be cashed out to the ledger and this session will become read-only.</p><p className="form-note">This cannot be undone. You can create a new table for your next session.</p>
        <p className="form-note">Off-table bounty balances remain separate. Closing the session does not settle or pay them.</p>
        <button className="button button-danger full-width" disabled={disable} onClick={() => void command({ type: 'close' }).then(ok => { if (ok) setModal(null); })}>{activeHand ? 'Close after this hand' : 'Close and record cash-outs'}</button></>}
      {modal === 'transfer' && <form onSubmit={event => { event.preventDefault(); void command({ type: 'transfer_host', playerId: hostTarget }).then(ok => { if (ok) setModal(null); }); }}>
        <label className="field"><span>New host</span><select required value={hostTarget} onChange={event => setHostTarget(event.target.value)}><option value="">Choose a seated player</option>{room.players.filter(player => !player.bot && player.id !== user.id && player.seat !== null).map(player => <option key={player.id} value={player.id}>{player.name}</option>)}</select></label>
        <p className="form-note">The new host can approve chip requests, change blinds, and close this session. You remain a player.</p><button className="button button-gold full-width" disabled={disable || !hostTarget}>Transfer host privileges <Crown size={17} /></button></form>}
      {modal === 'settings' && <form onSubmit={(event: FormEvent) => { event.preventDefault(); void command({
        type: 'settings', smallBlind: draftSettings.smallBlind, bigBlind: draftSettings.bigBlind, ante: draftSettings.ante,
        autoDeal: draftSettings.autoDeal, turnSeconds: draftSettings.turnSeconds, allowRebuys: draftSettings.allowRebuys,
        minBuyIn: draftSettings.minBuyIn, timeBankSeconds: draftSettings.timeBankSeconds, timeBankEveryHands: draftSettings.timeBankEveryHands,
      }).then(ok => { if (ok) { setModal(null); setNotice(activeHand ? 'Blind and clock changes take effect next hand.' : 'House rules updated.'); } }); }}>
        <p className="form-note">Blinds, regular antes, and clock settings change from the next hand. Change game variants in the Next hand panel. Currency, chip value, seat count, and maximum funded stack stay fixed.</p>
        <div className="field-grid"><Numeric label="Small blind" value={draftSettings.smallBlind} min={1} onChange={value => setDraftSettings({ ...draftSettings, smallBlind: value })} />
          <Numeric label="Big blind" value={draftSettings.bigBlind} min={2} onChange={value => setDraftSettings({ ...draftSettings, bigBlind: value })} />
          <Numeric label="Ante" value={draftSettings.ante} max={draftSettings.bigBlind} onChange={value => setDraftSettings({ ...draftSettings, ante: value })} />
          <Numeric label="Turn clock (seconds)" value={draftSettings.turnSeconds} min={15} max={120} onChange={value => setDraftSettings({ ...draftSettings, turnSeconds: value })} />
          <Numeric label="Minimum buy-in" value={draftSettings.minBuyIn} min={1} max={room.settings.maxBuyIn} onChange={value => setDraftSettings({ ...draftSettings, minBuyIn: value })}
            hint={`1–${chips(room.settings.maxBuyIn)} chips. Existing stacks, funding and cash-outs do not change.`} /></div>
        <TimeBankFields seconds={draftSettings.timeBankSeconds} everyHands={draftSettings.timeBankEveryHands}
          changeSeconds={value => setDraftSettings({ ...draftSettings, timeBankSeconds: value })}
          changeEveryHands={value => setDraftSettings({ ...draftSettings, timeBankEveryHands: value })} />
        <label className="checkbox"><input type="checkbox" checked={draftSettings.autoDeal} onChange={event => setDraftSettings({ ...draftSettings, autoDeal: event.target.checked })} /> Deal the next hand automatically</label>
        <label className="checkbox"><input type="checkbox" checked={draftSettings.allowRebuys} onChange={event => setDraftSettings({ ...draftSettings, allowRebuys: event.target.checked })} /> Allow rebuys after a player busts</label>
        <button className="button button-gold full-width" disabled={disable || !Number.isSafeInteger(draftSettings.minBuyIn) || draftSettings.minBuyIn < 1 || draftSettings.minBuyIn > room.settings.maxBuyIn}>Save house rules <Check size={17} /></button>
        <div className="host-danger-zone"><button type="button" className="text-button" onClick={() => setModal('transfer')}><Crown size={15} /> Transfer host</button><button type="button" className="text-button negative" onClick={() => setModal('close')}>End session <ArrowRight size={15} /></button></div>
      </form>}
    </Modal>}
  </div>;
}

function NextDealClock({ deadline, timeOffset }: { deadline: number; timeOffset: number }) {
  return <>Next hand in {useCountdown(deadline, timeOffset) ?? 0}s</>;
}

function PlayerTimeBank({ name, balanceMs, deadline, timeOffset }: {
  name: string; balanceMs: number; deadline: number | null; timeOffset: number;
}) {
  const remaining = useCountdown(deadline, timeOffset);
  const seconds = Math.min(Math.ceil(balanceMs / 1000), remaining ?? Infinity);
  return <span role="timer" aria-live="off" aria-label={`${name}'s time bank: ${seconds} seconds`}>
    Time bank: {seconds}s</span>;
}

function RunoutDecision({ room, hand, timeOffset, disabled, error, choose }: {
  room: RoomView; hand: NonNullable<RoomView['hand']>; timeOffset: number; disabled: boolean; error: string;
  choose: (count: RunoutCount) => Promise<boolean>;
}) {
  const vote = hand.runoutVote;
  const seconds = useCountdown(vote?.deadline ?? null, timeOffset);
  if (!vote) return null;
  const ownVote = vote.votes[room.youId];
  const eligible = vote.eligible.includes(room.youId);
  const expired = vote.deadline !== null && seconds === 0;
  return <section className="runout-decision" aria-labelledby="runout-heading">
    {error && <div className="error-banner" role="alert">{error}</div>}
    <div className="runout-title"><h2 id="runout-heading">How many times should we run it?</h2>
      <span className={`runout-clock ${room.paused ? 'clock-paused' : ''}`} role="timer" aria-live="off"
        aria-label={room.paused ? 'Runout decision paused' : seconds === null ? 'Runout clock waiting' : `${seconds} seconds to choose`}>
        {room.paused ? <><Pause size={14} /> Paused</> : seconds === null ? 'Clock waiting' : seconds ? `${seconds}s to choose` : 'Resolving choices…'}</span></div>
    <p>All betting has ended due to all-ins{hand.rules.postflopCap ? ' or the post-flop cap' : ''}. Choices mean <b>up to</b> that many runs; the lowest choice wins.
      {' '}A missing choice after 20 seconds defaults to <b>run once</b>.</p>
    <ul className="runout-players" aria-label="Eligible players">
      {vote.eligible.map(id => {
        const player = room.players.find(item => item.id === id);
        const choice = vote.votes[id];
        return <li key={id}><span>{player?.bot && <Bot size={13} />}{player ? <PlayerName player={player} /> : id}{id === room.youId && <small>YOU</small>}</span>
          <strong className={choice ? 'positive' : 'muted'}>{choice ? runLabel(choice) : 'Pending — defaults to once'}</strong></li>;
      })}
    </ul>
    <p className="runout-own-status" role="status">{!eligible ? 'You are observing. Only the eligible players above choose.'
      : ownVote ? `Your choice is submitted: ${runLabel(ownVote).toLowerCase()}. It is retained if the table pauses.`
        : room.paused ? 'Your decision is pending. The clock is paused; choose after the host resumes the table.'
          : expired ? 'The decision clock has ended. Waiting for the server to apply the once fallback.'
            : 'Your decision is pending. Choose your maximum below.'}</p>
    {eligible && <div className="runout-choices">{([1, 2, 3] as const).filter(count => count <= vote.maxRuns).map(count => <button type="button"
      key={count} className={`button ${ownVote === count ? 'button-gold' : 'button-outline'}`} aria-pressed={ownVote === count}
      disabled={disabled || room.paused || expired || ownVote !== undefined} onClick={() => void choose(count)}>
      {ownVote === count && <Check size={16} />}{runLabel(count)}</button>)}</div>}
    <p className="runout-deck-note"><b>Deck cap: {vote.maxRuns} {vote.maxRuns === 1 ? 'run' : 'runs'} available</b>
      {vote.maxRuns < hand.rules.maxRunouts ? `, reduced from the host's maximum of ${hand.rules.maxRunouts}` : ''}.
      {' '}Dealt cards, remaining board cards and burns limit the number of runs. Every run keeps the already-public board cards.
      {' '}Bots accept the available maximum. No additional private cards are revealed during this decision.</p>
  </section>;
}

function NextHandPanel({ room, disabled, error, save }: {
  room: RoomView; disabled: boolean; error: string; save: (rules: HandRules) => Promise<boolean>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<HandRules>({ ...room.nextHandRules, bountySettlement: 'chips' });
  const [failed, setFailed] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const firstAttribute = useRef<HTMLInputElement>(null);
  const wasExpanded = useRef(false);
  useEffect(() => {
    if (expanded) firstAttribute.current?.focus();
    else if (wasExpanded.current) toggle.current?.focus();
    wasExpanded.current = expanded;
  }, [expanded]);
  const isHost = room.hostId === room.youId;
  const canEdit = isHost && room.status === 'open';
  const editing = expanded && canEdit;
  const active = room.hand && room.hand.street !== 'complete';
  const rules = editing ? draft : room.nextHandRules;
  const valid = Number.isSafeInteger(draft.bombAnte) && draft.bombAnte >= 1 && draft.bombAnte <= 10_000_000 &&
    Number.isSafeInteger(draft.indianAnte) && draft.indianAnte >= 1 && draft.indianAnte <= 10_000_000 &&
    Number.isSafeInteger(draft.omahaAnte) && draft.omahaAnte >= 1 && draft.omahaAnte <= 10_000_000 &&
    Number.isSafeInteger(draft.sevenDeuceBounty) && draft.sevenDeuceBounty >= 0 && draft.sevenDeuceBounty <= 10_000_000 &&
    Number.isSafeInteger(draft.postflopCap ?? 0) && (draft.postflopCap ?? 0) >= 0 && (draft.postflopCap ?? 0) <= 10_000_000;
  return <section className="next-hand-panel" aria-labelledby="next-hand-title">
    <header><div><span className="eyebrow">YOUR NIGHT, YOUR MIX</span><h2 id="next-hand-title">Next hand</h2></div>
      {canEdit && <button type="button" ref={toggle} className="button button-small button-outline"
        aria-expanded={expanded} aria-controls="next-hand-editor" disabled={disabled} onClick={() => {
          if (!expanded) { setDraft({ ...room.nextHandRules, bountySettlement: 'chips' }); setFailed(false); }
          setExpanded(!expanded);
        }}>{expanded ? 'Cancel changes' : 'Choose next hand'}<ChevronDown size={15} className={expanded ? 'chevron-open' : ''} /></button>}</header>
    <div className="hand-rules-summary">
      <div className="active-hand-rules"><small>{active ? `ACTIVE HAND #${room.hand!.number} · FROZEN` : room.hand ? `LAST HAND #${room.hand.number}` : 'NO ACTIVE HAND'}</small>
        <strong>{room.hand ? handGameLabel(room.hand) : 'Waiting for the first deal'}</strong>
        <span>{room.hand ? ruleSummary(room.hand.rules, isLegacyIndianHand(room.hand)) : 'The queued rules apply when the host deals.'}</span></div>
      <div className="queued-hand-rules"><small>{room.status === 'closed' ? 'LAST QUEUED SELECTION' : 'QUEUED · NEXT DEAL & EVERY DEAL AFTER'}</small>
        <strong>{rulesGameLabel(room.nextHandRules)}</strong><span>{ruleSummary(room.nextHandRules)}</span></div>
    </div>
    <p className="next-hand-explainer">Changes affect future deals only, never the hand already in play. The queued selection stays until the host changes it.</p>
    {active && room.hand!.rules.bountySettlement === 'obligation' && supportsSevenDeuce(room.hand!.rules) && room.hand!.rules.sevenDeuceBounty > 0 &&
      <p className="form-note">Legacy active hand: the frozen 7/2 rule records unpaid off-table obligations only; no stack chips will be collected for this hand.
        {' '}New hands use automatic chip payments. Existing obligations are never charged retroactively.</p>}
    {editing && <form id="next-hand-editor" aria-label="Next-hand rules" onSubmit={event => {
      event.preventDefault();
      if (!valid || disabled) return;
      setFailed(false);
      void save({ ...draft, ...handModifiers(draft), game: handGameVariant(draft), bountySettlement: 'chips' })
        .then(ok => { if (ok) setExpanded(false); else setFailed(true); });
    }}>
      {failed && <div className="error-banner" role="alert">{error || 'The next-hand selection was not saved. Please try again.'}</div>}
      <fieldset className="hand-attributes"><legend>Hand attributes (combine any)</legend>
        <label className="checkbox"><input ref={firstAttribute} type="checkbox" checked={isOmaha(draft)}
          onChange={event => setDraft({ ...draft, ...handModifiers(draft), game: event.target.checked ? 'omaha' : 'holdem',
            sevenDeuceBounty: event.target.checked ? 0 : draft.sevenDeuceBounty })} /> Omaha (four cards)</label>
        <label className="checkbox"><input type="checkbox" checked={isPotLimit(draft)}
          onChange={event => setDraft({ ...draft, potLimit: event.target.checked })} /> Pot limit</label>
        <label className="checkbox"><input type="checkbox" checked={isDoubleBoard(draft)}
          onChange={event => setDraft({ ...draft, doubleBoard: event.target.checked })} /> Double board</label>
        <label className="checkbox"><input type="checkbox" checked={isBombPot(draft)}
          onChange={event => setDraft({ ...draft, bombPot: event.target.checked })} /> Bomb pot</label>
        <label className="checkbox"><input type="checkbox" checked={isIndian(draft)}
          onChange={event => setDraft({ ...draft, indian: event.target.checked,
            sevenDeuceBounty: event.target.checked ? 0 : draft.sevenDeuceBounty })} /> Indian (face-out cards)</label>
      </fieldset>
      <div className="field-grid">
        {isBombPot(draft) && <Numeric label="Bomb ante (chips per player)" value={draft.bombAnte} min={1}
          onChange={bombAnte => setDraft({ ...draft, bombAnte })} hint="Ante only; the flop is dealt immediately on each board. No blinds or preflop betting." />}
        {!isBombPot(draft) && isIndian(draft) && <Numeric label="Indian round buy-in (ante per player)" value={draft.indianAnte} min={1}
          onChange={indianAnte => setDraft({ ...draft, indianAnte })} hint="Mandatory each hand, from existing chips, before normal blinds. Replaces the regular table ante." />}
        {!isBombPot(draft) && !isIndian(draft) && isOmaha(draft) && <Numeric label="Omaha round buy-in (ante per player)" value={draft.omahaAnte} min={1}
          onChange={omahaAnte => setDraft({ ...draft, omahaAnte })} hint="Mandatory each hand, from existing chips, before normal blinds. Replaces the regular table ante; does not count toward the post-flop cap." />}
        <Numeric label="Post-flop cap per player (chips)" value={draft.postflopCap ?? 0} min={0}
          onChange={postflopCap => setDraft({ ...draft, postflopCap })}
          hint="0 means no cap. One limit across flop, turn, and river; excludes antes, blinds, and preflop bets. Unused stack chips are never committed." />
        {supportsSevenDeuce(draft) && <Numeric label="7/2 offsuit bounty (chips per opponent)" value={draft.sevenDeuceBounty}
          onChange={sevenDeuceBounty => setDraft({ ...draft, sevenDeuceBounty })} hint="0 disables. Paid automatically from post-pot stacks; any shortage remains owed separately off-table." />}
        <label className="field"><span>All-in runout consent</span><select value={draft.maxRunouts}
          onChange={event => setDraft({ ...draft, maxRunouts: Number(event.target.value) as RunoutCount })}>
          <option value={1}>Run once — no vote</option><option value={2}>Allow up to twice</option><option value={3}>Allow up to three times</option>
        </select><small>Offered after betting ends due to all-ins or the post-flop cap, subject to deck capacity.</small></label>
      </div>
      {!valid && <p className="negative form-note" role="status">Use whole-chip amounts: antes from 1 to 10,000,000; bounty and post-flop cap from 0 to 10,000,000.</p>}
      <button className="button button-gold" disabled={disabled || !valid}>Save next-hand rules <Check size={16} /></button>
    </form>}
    <div className="mixed-house-rules" aria-label={editing ? 'Draft game house rules' : 'Queued game house rules'}>
      <strong>{editing ? 'DRAFT HOUSE RULES' : 'QUEUED HOUSE RULES'}</strong>
      {isOmaha(rules) ? <p>Four hole cards. Use <b>exactly two hole cards and three cards from one board</b>.
        {' '}The 7/2 bounty is Hold'em-only.</p>
        : <p>Texas Hold'em: two hole cards. Best five-card poker hand wins, using any combination of hole and board cards.
        {supportsSevenDeuce(rules) && (rules.sevenDeuceBounty > 0 ? <> A sole winner of all positive pot awards with 7/2 offsuit earns {chips(rules.sevenDeuceBounty)} chips from <b>each other dealt-in player</b>, including folded or busted players.
          {' '}Split or partial wins do not qualify. The winning 7/2 is shown even when everyone folds.
          {rules.bountySettlement === 'obligation'
            ? ' Legacy obligation mode: the bonus is owed off-table; no stacks change and no payment is collected.'
            : ' After pot payouts, each payer automatically pays up to their remaining stack. Any shortage, including the full amount for a zero stack, remains owed separately off-table. The pot, buy-ins, and recorded cash-outs do not change.'}</>
          : ' The 7/2 offsuit bounty is off.')}</p>}
      <p>{isPotLimit(rules) ? 'Pot-limit betting: raises and all-ins must fit the pot limit.' : 'No-limit betting, subject to your remaining stack and any post-flop cap.'}</p>
      {!!rules.postflopCap && <p>Each player may wager at most <b>{chips(rules.postflopCap)} chips total across the flop, turn, and river</b>.
        {' '}Antes, blinds, and preflop bets are excluded. At the cap, you stay eligible for covered pots but cannot bet more; unused chips remain in your stack.
        {' '}If pot limit is also selected, both limits apply.</p>}
      {isIndian(rules) && <p>Everyone else can see all of your hole cards, but you cannot until you fold or the hand ends. Indian visibility combines with either two-card Hold'em or four-card Omaha.</p>}
      {isDoubleBoard(rules) && <p>Two community boards share the pot equally, including every side pot. Each board is evaluated separately; odd chips go to the first board.</p>}
      {isBombPot(rules) && <p>Each player posts the bomb ante of <b>{chips(rules.bombAnte)} chips</b> from their existing stack. A flop is dealt on each board immediately, with no blinds or preflop betting. Short stacks post their remaining chips.</p>}
      {!isBombPot(rules) && (isIndian(rules) || isOmaha(rules)) && <p>Mandatory round buy-in: <b>{chips(isIndian(rules) ? rules.indianAnte : rules.omahaAnte)} chips per dealt-in player</b>,
        {' '}posted automatically as an ante from existing stacks, in addition to blinds. It replaces the regular table ante, never buys extra chips, and does not count toward calling a bet.
        {' '}A short stack posts its remaining chips and is all-in. Table buy-in limits remain separate.</p>}
      <p>{rules.maxRunouts === 1 ? 'Run once: normal dealing, without a runout vote.' : `After betting is over due to all-ins or caps, eligible players may consent to up to ${rules.maxRunouts} runs. Lowest choice wins; missing choices after 20 seconds mean once. Deck capacity may lower the maximum.`}</p>
    </div>
  </section>;
}
