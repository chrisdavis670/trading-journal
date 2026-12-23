// Built-in coaching for the Psychology questionnaire. No AI and no internet needed.
// Each entry has the same shape the AI version produces: label, rootCause, warningSigns, coachingResponse, mantra.
export const BUILTIN_COACHING = {
  q_cut: {
    label: "Cutting winners early",
    rootCause: "Once a trade is in profit, the brain treats the open gain as something you already own, so the fear of losing it feels bigger than the wish to earn more. Closing early swaps a bigger, uncertain gain for a small, certain one. It feels safe, but it quietly shrinks your average win while your losses stay full size.",
    warningSigns: ["Your eyes go to the floating P&L instead of the chart", "You start bargaining: \"just take something\" while price is still moving toward target", "You close at the first small pullback, then watch price reach your target", "Your average win is clearly smaller than your average loss"],
    coachingResponse: "Decide the exit before you enter. Write down your target and the single reason that would make you leave early (a real invalidation, not a feeling). If neither has happened, the trade is not yours to touch.\n\nHide the dollar P&L while in a trade if your platform allows it, and manage by price and structure only. Money numbers are what trigger the fear.\n\nUse the \"After I exited, price…\" and \"Why I exited\" boxes when you log a trade. After a few weeks your own numbers will show how much the early exits really cost, which is more convincing than any advice.\n\nIf you cannot sit through a full-size winner, trade smaller until a normal drawdown feels boring. Fear of giving profit back is often just position size that is too big for your nerves.",
    mantra: "My plan decides the exit, not my fear."
  },
  q_over: {
    label: "Trading out of boredom",
    rootCause: "Waiting is uncomfortable. When nothing is happening, the mind looks for action and talks itself into a setup that is not really there. You are not trading the market, you are trading your need to do something.",
    warningSigns: ["You open a chart with no plan and \"just look\" for something", "You lower your standards: \"it's close enough\"", "Trade count rises on slow, choppy days", "You cannot say why you entered in one clear sentence"],
    coachingResponse: "Your edge only exists on your setup. Define it in writing: what must be true to enter. If you cannot tick every box, there is no trade, and no trade is a perfectly good outcome for the day.\n\nGive yourself a rule for the boredom itself: a daily trade cap, and when you hit it, close the platform. Plan what you will do with the waiting time (walk, review yesterday, read) so waiting has a job.\n\nBefore each entry say out loud: \"What is my setup and where is it invalid?\" If you hesitate, you are bored, not ready.\n\nTrack it. The Tilt tab flags days over your trade cap. If those days are your worst, let that be the proof that doing nothing is part of the strategy.",
    mantra: "No setup, no trade. Waiting is my job."
  },
  q_hes: {
    label: "Hesitating on valid setups",
    rootCause: "After a loss or a bad stretch the mind protects you by freezing. The setup is valid, but you feel the pain of being wrong more than the value of being right, so you wait for \"more confirmation\" until the move has gone. Then you feel regret and trust yourself less next time.",
    warningSigns: ["You see the setup form and feel your stomach tighten", "You ask for one more confirmation that is not in your rules", "You enter late, at a worse price, or not at all", "You feel regret or frustration right after a missed move"],
    coachingResponse: "Make the decision mechanical. If every item on your checklist is met, you take the trade, with your stop and size already decided. The only question left is \"does my checklist say yes?\"\n\nRemember that one trade means nothing. An edge shows up over many trades, so any single loss is just the cost of doing business. Think in sets of 20 trades, not one.\n\nIf you freeze, shrink the size until taking the trade feels easy. Taking a valid setup at small size is far better than missing it at full size.\n\nAfter a miss, write one line: what stopped me? Patterns show quickly (after losses, after big wins, at certain times).",
    mantra: "If the checklist says yes, I take it."
  },
  q_rev: {
    label: "Revenge trading after a loss",
    rootCause: "A loss feels like something taken from you, and the urge to win it back immediately is the brain trying to remove the pain. The next trade is no longer about your edge, it is about your feelings. That is why revenge trades are usually bigger, faster and worse.",
    warningSigns: ["Your heart rate rises and you feel the need to get it back right now", "You re-enter within minutes of a loss", "You skip your checklist or your stop", "You think about the money lost instead of the next setup"],
    coachingResponse: "Put a rule between the loss and the next trade. After any loss, stop for at least 15 minutes: stand up, leave the screen, breathe slowly. Make it automatic, like a pit stop.\n\nSet a daily loss limit and a loss-streak limit (for example two losses in a row and you are done). Decide these when you are calm, never mid-session.\n\nWhen the urge hits, name it: \"This is the urge to get it back.\" Naming it takes away much of its power. Then write one line about the last trade before touching the next.\n\nThe Tilt tab and your Mistakes stats already catch quick re-entries after a loss. Look at what they cost you. Seeing the real dollar number makes the cooldown rule easy to keep.",
    mantra: "A loss is a cost. I pause and wait for my setup."
  },
  q_fomo: {
    label: "Chasing price after missing entry",
    rootCause: "Watching a move leave without you triggers fear of missing out, and the brain wants back in at any price. But the entry you chase has worse risk-to-reward, a wider stop and usually the move is already tired, so you pay the most for the least edge.",
    warningSigns: ["You see a big candle running and feel you must get in", "You enter far from your planned level", "You widen your stop or skip it to justify a late entry", "You feel relief only when you are in, not when the setup is right"],
    coachingResponse: "Decide in advance what you will do if you miss it: nothing. There will be another setup. Markets offer one every day, but your account only has so many chances.\n\nUse a maximum chase distance. If price is more than a set number of points away from your level, the trade is cancelled. Use a pending limit order at your level so you are not tempted to watch and react.\n\nWhen you feel FOMO, ask: \"If this move were already over, would I still want this entry?\" If not, it is FOMO.\n\nTag these trades (FOMO entry, Chased price) when you log them. Your Mistakes stats will show what chasing costs, and that number is a better teacher than any lecture.",
    mantra: "I don't chase. The next setup is coming."
  },
  q_size: {
    label: "Increasing size after a loss",
    rootCause: "Raising size after a loss is an attempt to recover faster. It feels logical, but it makes the account depend on one trade, increases emotion and removes the margin for error. One more loss then turns a bad day into a damaging one.",
    warningSigns: ["You think about how many points or dollars it takes to get back to even", "You double or add lots after a losing trade", "You break your own risk rule \"just this once\"", "Your biggest losses come right after a loss"],
    coachingResponse: "Fix your size in advance and do not change it during the session. A simple rule: same size every trade. If you want to change it, only do so between sessions when calm, never right after a loss.\n\nSize is a risk decision, not a profit decision. Decide the dollar amount you are willing to lose on a single trade, then size from your stop distance. Recovery is a matter of many small trades, not one big one.\n\nIf a loss makes you want to size up, that is the signal to stop trading for the day or drop to minimum size.\n\nReview your size-after-loss trades in the Tilt tab. They show how often it happened and what it cost.",
    mantra: "Same size, every trade. I recover one trade at a time."
  },
};

export const COACHING_IDS = Object.keys(BUILTIN_COACHING);
export function builtinProfile(questionIds) {
  return questionIds.filter(id => BUILTIN_COACHING[id]).map(id => ({ id, qid: id, builtin: true, ...BUILTIN_COACHING[id] }));
}
