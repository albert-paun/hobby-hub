// Prompts for "Suggest a topic" when the user has not set their own in
// Settings. Deliberately nothing about work.
export const TOPICS: string[] = [
  "What would a town designed for walking look like?",
  "Is fixing things yourself worth the time it takes?",
  "Should libraries lend tools as well as books?",
  "What does a good apology sound like?",
  "Why do people keep old phones in a drawer?",
  "Is a recipe ever finished?",
  "What makes a game fair?",
  "Should every city have a free public workshop?",
  "Why do maps still matter when phones give directions?",
  "What would you teach a ten-year-old about money?",
  "Is boredom useful?",
  "What is the best way to learn from a mistake?",
  "Would a four-day school week work?",
  "Why do some songs feel like a particular season?",
  "What makes a good neighbour?",
  "Should old buildings be kept or replaced?",
  "Is it better to plan a trip or to wander?",
  "How would you explain the internet to someone from 1900?",
  "What would you put in a time capsule for 50 years from now?",
  "Why do people collect things?",
];
/** One of `topics` (the user's own from Settings), or of TOPICS when there are none. */
export function randomTopic(rand: () => number = Math.random, topics: string[] = []): string {
  const list = topics.length ? topics : TOPICS;
  return list[Math.floor(rand() * list.length) % list.length];
}
