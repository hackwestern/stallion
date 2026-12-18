const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));

/**
 * Plan which team each judge visits in each round.
 *
 * List the teams in walking order. The list is repeated once per visit and cut
 * into one run of neighbouring teams per judge. Every judge moves one team
 * along each round, so judges who start at different teams never meet.
 *
 * @template T, J
 * @param {readonly T[]} teams in walking order (a snake through the rows works well)
 * @param {readonly J[]} judges
 * @param {{ visits?: number }} [options] different judges per team (default 3)
 * @returns {{ judge: J, rounds: (T | null)[] }[]} null = a free round
 */
export function buildSchedule(teams, judges, { visits = 3 } = {}) {
  const T = teams.length;
  const J = judges.length;
  if (T === 0) throw new Error("Add at least one team.");
  if (!Number.isInteger(visits) || visits < 1) {
    throw new Error("Visits per team must be a whole number, 1 or more.");
  }
  if (J < visits) {
    throw new Error(`Each team needs ${visits} different judges, but you have ${J}.`);
  }
  if (J > T) {
    throw new Error(`There are more judges (${J}) than teams (${T}), so two judges would share a team.`);
  }

  const slots = T * visits;
  const roundCount = Math.ceil(slots / J);

  // When J and visits share a factor, the cut repeats exactly: the judges split
  // into `groups` groups with the same starting teams. Shift each group by a
  // different amount, smaller than the gap between starts, to keep them apart.
  const groups = gcd(J, visits);
  const groupSize = J / groups;
  const gap = Math.floor((groups * T) / J);

  return judges.map((judge, k) => {
    const start = Math.floor((k * slots) / J);
    const end = Math.floor(((k + 1) * slots) / J);
    const shift = Math.floor((Math.floor(k / groupSize) * gap) / groups);
    const rounds = Array.from({ length: roundCount }, (_, r) =>
      start + r < end ? teams[(start + shift + r) % T] : null,
    );
    return { judge, rounds };
  });
}
