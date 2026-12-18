function workRow(round, relation, durationSeconds) {
  return { phase: 'work', round, durationSeconds, relation };
}

function restRow(round, relation, durationSeconds) {
  return { phase: 'rest', round, durationSeconds, relation };
}

function appendUpcomingWork(rows, firstRound, finalRound, count, durationSeconds) {
  for (let round = firstRound, added = 0; added < count && round <= finalRound; round += 1, added += 1) {
    rows.push(workRow(round, 'upcoming', durationSeconds));
  }
}

function laterWorkCount(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}

export function buildSessionPath(config, state, upcomingWorkCount = 2) {
  const rows = [];
  const finalRound = config.rounds;
  const laterCount = laterWorkCount(upcomingWorkCount);

  if (state.status === 'complete' || state.phase === 'complete') {
    return [workRow(finalRound, 'complete', config.work)];
  }

  const currentRound = state.round;
  if (state.phase === 'rest' && config.rest > 0) {
    rows.push(restRow(currentRound, 'current', config.rest));

    if (currentRound < finalRound) {
      const nextRound = currentRound + 1;
      rows.push(workRow(nextRound, 'next', config.work));
      appendUpcomingWork(rows, nextRound + 1, finalRound, laterCount, config.work);
    }
    return rows;
  }

  rows.push(workRow(currentRound, 'current', config.work));
  if (currentRound >= finalRound) {
    return rows;
  }

  if (config.rest > 0) {
    rows.push(restRow(currentRound, 'next', config.rest));
    appendUpcomingWork(rows, currentRound + 1, finalRound, laterCount, config.work);
  } else {
    rows.push(workRow(currentRound + 1, 'next', config.work));
    appendUpcomingWork(rows, currentRound + 2, finalRound, laterCount, config.work);
  }

  return rows;
}
