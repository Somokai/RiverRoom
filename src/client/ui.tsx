import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type PropsWithChildren } from 'react';
import { X, Spade } from 'lucide-react';
import { boardRuns, chips, handAnte, isBombPot, isDoubleBoard, isIndian, isOmaha, isPotLimit, money, supportsSevenDeuce, type BountyAward, type Card, type Hand, type HandRules, type Player, type RoomView } from '../shared/model';
import { findPlayerEmoji } from '../shared/emoji';
import { boardCardKey } from './tableMotion';

export function Modal({ title, subtitle, close, children, wide = false }: PropsWithChildren<{
  title: string; subtitle?: string; close: () => void; wide?: boolean;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previousFocus = document.activeElement;
    dialog.showModal();
    document.body.classList.add('modal-open');
    return () => {
      dialog.close();
      document.body.classList.remove('modal-open');
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return <dialog ref={ref} className={`modal ${wide ? 'modal-wide' : ''}`} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === ref.current) close(); }}>
    <header className="modal-heading"><div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button className="icon-button" aria-label="Close dialog" onClick={close}><X size={20} /></button></header>
    {children}
  </dialog>;
}

export function PlayerEmoji({ value }: { value?: string | null }) {
  const choice = findPlayerEmoji(value);
  return choice ? <span className="player-emoji" role="img" aria-label={choice.label} title={choice.label}>{choice.value}</span> : null;
}

export function PlayerName({ player }: { player: Pick<Player, 'name' | 'emoji'> }) {
  return <span className="player-label"><span className="player-name-text" title={player.name}>{player.name}</span><PlayerEmoji value={player.emoji} /></span>;
}

const suits: Record<string, string> = { s: '\u2660', h: '\u2665', d: '\u2666', c: '\u2663' };
const suitNames: Record<string, string> = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
const rankNames: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };
export const cardLabel = (card: Card) => `${rankNames[card[0]!] ?? card[0]} of ${suitNames[card[1]!]}`;
export function PlayingCard({ card, small = false, index = 0, placeholder = false, motionKey }: {
  card?: Card | null; small?: boolean; index?: number; placeholder?: boolean; motionKey?: string;
}) {
  if (placeholder) return <div data-motion-card={motionKey} className={`playing-card card-placeholder ${small ? 'card-small' : ''}`} aria-hidden="true"><Spade size={24} strokeWidth={1} /></div>;
  if (!card) return <div data-motion-card={motionKey} role="img" className={`playing-card card-back ${small ? 'card-small' : ''}`} aria-label="Face-down card"><Spade size={small ? 16 : 28} strokeWidth={1.25} /></div>;
  const red = card[1] === 'h' || card[1] === 'd';
  const rank = card[0] === 'T' ? '10' : card[0];
  return <div data-motion-card={motionKey} role="img" className={`playing-card card-face ${red ? 'red-suit' : 'black-suit'} ${small ? 'card-small' : ''}`}
    aria-label={cardLabel(card)} style={{ '--delay': `${index * 65}ms` } as CSSProperties}>
    <div className="card-corner"><strong>{rank}</strong></div>
    <span className="card-suit">{suits[card[1]!]}</span>
    <div className="card-corner corner-bottom"><strong>{rank}</strong></div>
  </div>;
}
export function ChipStack({ gold = false, small = false }: { gold?: boolean; small?: boolean }) {
  return <span className={`chip-stack ${gold ? 'gold-chips' : ''} ${small ? 'small-chips' : ''}`} aria-hidden="true">
    <i /><i /><i /><i />
  </span>;
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'compact-brand' : ''}`}><span className="brand-mark"><Spade size={25} fill="currentColor" strokeWidth={1} /></span>
    <span>river<span className="brand-light">room</span><small>THE GOOD KIND OF ALL IN.</small></span></div>;
}
export function Numeric({ label, value, onChange, min = 0, max = 10_000_000, step = 1, hint }: {
  label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; hint?: string;
}) {
  const id = useId();
  return <label className="field" htmlFor={id}><span id={`${id}-label`}>{label}</span>
    <input id={id} aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined}
      type="number" inputMode="numeric" required value={Number.isFinite(value) ? value : ''} min={min} max={max} step={step}
      onChange={event => onChange(event.currentTarget.value === '' ? Number.NaN : Number(event.currentTarget.value))} />
    {hint && <small id={`${id}-hint`}>{hint}</small>}</label>;
}

export function TimeBankFields({ seconds, everyHands, changeSeconds, changeEveryHands }: {
  seconds: number; everyHands: number; changeSeconds: (value: number) => void; changeEveryHands: (value: number) => void;
}) {
  return <><div className="field-grid">
    <Numeric label="Time bank added (seconds)" value={seconds} min={0} max={3600} onChange={changeSeconds}
      hint="0 stops new awards. Existing banked time stays available." />
    <Numeric label="Add time bank every (hands)" value={everyHands} min={1} max={1000} onChange={changeEveryHands}
      hint="Counts completed hands you play, including folds. Sitting out does not count." />
  </div><p className="form-note">Players start with an empty bank. These awards accumulate without a cap and are used automatically after the normal turn clock expires.
    {' '}Unused turn-clock seconds are discarded, never banked. Unspent time-bank seconds carry forward.</p></>;
}

export const signedChips = (value: number) => `${value >= 0 ? '+' : ''}${chips(value)}`;
export const bountyLabel = (value: number) => value > 0 ? 'Bounty receivable' : value < 0 ? 'Bounty owed' : 'Bounty balance';
export const runLabel = (count: number) => count === 1 ? 'Run once' : count === 2 ? 'Up to twice' : 'Up to three times';

export function ruleSummary(rules: HandRules, legacyIndian = false): string {
  const runs = rules.maxRunouts === 1 ? 'run once' : `consent for up to ${rules.maxRunouts} runs`;
  if (legacyIndian) return `${chips(rules.indianAnte)} ante · legacy one-card hand · one betting round`;
  const details = [
    isPotLimit(rules) ? 'pot limit' : 'No limit',
    `${isOmaha(rules) ? 'four' : 'two'} ${isIndian(rules) ? 'face-out' : 'private'} cards`,
  ];
  if (isDoubleBoard(rules)) details.push('two boards');
  if (isBombPot(rules) || isIndian(rules) || isOmaha(rules))
    details.push(`${chips(handAnte(rules, { ante: 0 }))} round ante`);
  if (isBombPot(rules)) details.push('no blinds or preflop betting');
  if (supportsSevenDeuce(rules)) details.push(rules.sevenDeuceBounty ? `${chips(rules.sevenDeuceBounty)} per opponent for 7/2` : '7/2 bounty off');
  if (supportsSevenDeuce(rules) && rules.sevenDeuceBounty > 0)
    details.push(rules.bountySettlement === 'obligation' ? 'legacy unpaid obligations' : 'automatic chip payment');
  if (rules.postflopCap) details.push(`${chips(rules.postflopCap)} post-flop cap per player`);
  return [...details, runs].join(' · ');
}

export function RabbitBoards({ hand }: { hand: Pick<Hand, 'id' | 'rabbitBoards'> }) {
  if (!hand.rabbitBoards) return null;
  return <section className="rabbit-boards" aria-label="Rabbit chase">
    <p><b>Rabbit chase</b> - Hypothetical community cards only. The hand result is unchanged.</p>
    <CommunityBoards hand={{ id: `${hand.id}-rabbit`, boards: hand.rabbitBoards, runoutBoards: [] }} small complete />
  </section>;
}

export function CommunityBoards({ hand, small = false, complete = false, motion = false, allRuns = false, onRunChange }: {
  hand: Pick<Hand, 'id' | 'boards' | 'runoutBoards'> & Partial<Pick<Hand, 'runoutVote'>>;
  small?: boolean; complete?: boolean; motion?: boolean; allRuns?: boolean; onRunChange?: () => void;
}) {
  const id = useId();
  const [selection, setSelection] = useState({ handId: hand.id, run: 0 });
  const runs = boardRuns(hand.runoutVote ? { boards: hand.boards, runoutBoards: [] } : hand);
  const selected = selection.handId === hand.id ? Math.min(selection.run, runs.length - 1) : 0;
  const boards = runs[selected] ?? [];
  if (!boards.length) return null;
  const renderBoards = (boards: Card[][], runIndex: number) => boards.map((cards, boardIndex) => <div className="community-board" role="group"
    aria-label={`Run ${runIndex + 1}, board ${boardIndex + 1}`} key={boardIndex}>
    {boards.length > 1 && <span className="board-label">Board {boardIndex + 1}</span>}
    {complete && !cards.length ? <span className="empty-board">Won without community cards</span>
      : <div className="board-cards">{Array.from({ length: 5 }, (_, index) => <PlayingCard
        key={`${hand.id}:${runIndex}:${boardIndex}:${cards[index] ?? index}`}
        card={cards[index]} placeholder={!cards[index]} small={small} index={index}
        motionKey={motion ? boardCardKey(runIndex, boardIndex, index) : undefined} />)}</div>}
  </div>);
  if (allRuns && runs.length > 1) return <div className="community-boards all-runouts" role="group" aria-label="All board runs">
    {runs.map((boards, runIndex) => <section className="felt-run" key={`${hand.id}:${runIndex}`} aria-label={`Run ${runIndex + 1}`}>
      <span className="felt-run-label">Run {runIndex + 1}</span>
      <div className="boards-panel">{renderBoards(boards, runIndex)}</div>
    </section>)}
  </div>;
  return <div className={`community-boards ${boards.length > 1 ? 'dual-board' : ''} ${small ? 'history-boards' : ''}`}>
    {runs.length > 1 && <div className="run-tabs" role="tablist" aria-label="Board runs">
      {runs.map((_, index) => <button key={index} type="button" role="tab" id={`${id}-tab-${index}`}
        aria-selected={selected === index} aria-controls={`${id}-panel`} tabIndex={selected === index ? 0 : -1}
        onClick={() => { onRunChange?.(); setSelection({ handId: hand.id, run: index }); }}
        onKeyDown={event => {
          const next = event.key === 'ArrowRight' ? (index + 1) % runs.length
            : event.key === 'ArrowLeft' ? (index + runs.length - 1) % runs.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? runs.length - 1 : null;
          if (next === null) return;
          event.preventDefault();
          onRunChange?.();
          setSelection({ handId: hand.id, run: next });
          document.getElementById(`${id}-tab-${next}`)?.focus();
        }}>Run {index + 1}</button>)}
    </div>}
    <div className="boards-panel" id={`${id}-panel`} role={runs.length > 1 ? 'tabpanel' : undefined}
      aria-labelledby={runs.length > 1 ? `${id}-tab-${selected}` : undefined} tabIndex={runs.length > 1 ? 0 : undefined}>
      {renderBoards(boards, selected)}
    </div>
  </div>;
}

export function BountyNotice({ bounty, room }: { bounty: BountyAward; room: Pick<RoomView, 'players' | 'settings'> }) {
  const name = (id: string) => room.players.find(player => player.id === id)?.name ?? id;
  const payments = bounty.payments;
  if (payments && typeof bounty.totalPaid === 'number') {
    const remainder = bounty.totalAmount - bounty.totalPaid;
    return <div className="bounty-award" role="note" aria-label="Seven-deuce bounty">
      <strong>7/2 offsuit bonus: {name(bounty.winnerId)} received {chips(bounty.totalPaid)} chips automatically.</strong>
      <p>{chips(bounty.amount)} each from {bounty.payerIds.map(name).join(', ')}. The winning 7/2 is intentionally revealed, even on an uncontested win.</p>
      {bounty.payerIds.map(id => <p key={id}>{name(id)}: {chips(payments[id] ?? 0)} chips paid automatically.
        {(payments[id] ?? 0) < bounty.amount && <> {chips(bounty.amount - (payments[id] ?? 0))} chips equivalent still owed separately.</>}</p>)}
      <small>{remainder > 0
        ? `${chips(remainder)} chips equivalent remain owed off-table. Unpaid balances are not collected later automatically.`
        : 'Fully settled in table chips. No unpaid bounty remains.'}
        {' '}Automatic payments move post-pot stack chips, not the pot or recorded buy-ins/cash-outs.</small>
    </div>;
  }
  return <div className="bounty-award" role="note" aria-label="Seven-deuce bounty">
    <strong>7/2 offsuit bonus: {name(bounty.winnerId)} is owed {chips(bounty.totalAmount)} chips equivalent
      {' '}({money(bounty.totalAmount * room.settings.chipValueCents, room.settings.currency)}).</strong>
    <p>{chips(bounty.amount)} each from {bounty.payerIds.map(name).join(', ')}. The winning 7/2 is intentionally revealed, even on an uncontested win.</p>
    <small>Off-table settlement only. This bonus does not change stacks or cash-outs; no payment has been collected.</small>
  </div>;
}
