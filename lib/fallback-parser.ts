import { SLOTS } from './core/rules.ts'
import type { Rules } from './core/types.ts'

// `\b` knows only ASCII letters, so words are bounded by these two instead.
const START = String.raw`(?<![\p{L}\d])`
const END = String.raw`(?![\p{L}\d])`
/** Joins alternatives into one group. Entries may be written over several lines. */
const any = (...parts: string[]) => `(?:${parts.join('|')})`
const words = (...parts: string[]) => new RegExp(START + any(...parts) + END, 'gu')

// --- pauses ---

const PAUSED = String.raw`(?:be )?(?:paus(?:e|ed|ing)|resum(?:e|ed|ing)|interrupt(?:ed)?|split|stop(?:ped)?)(?: (?:and|or) resumed?)?`
const TOGETHER = any('consecutive(?:ly)?', 'back[- ]to[- ]back', 'in a row', 'continuous(?:ly)?', 'contiguous', 'adjacent', 'uninterrupted')
const PAUSED_RU = String.raw`(?:(?:ставить|поставить|делать|сделать|на|с|и) )*(?:пауз|перерыв|прерыв|прерв|останов|возобнов|продолж)\p{L}*`
const PAUSED_UK = String.raw`(?:(?:ставити|поставити|робити|зробити|на|з|із|і|й|та) )*(?:пауз|перерв|перерив|зупин|віднов|продовж)\p{L}*`

const PAUSE_OK = any(
  String.raw`any two`,
  String.raw`(?:can|could|may|able to|possible to|okay to|ok to|fine to) (?:also |still |easily |safely )?${PAUSED}`,
  String.raw`pause and resume`,
  String.raw`(?:pauses?|pausing|breaks?|gaps?) (?:is|are) (?:fine|ok|okay|allowed|possible|acceptable|no problem)`,
  String.raw`(?:do not|don't) mind (?:a |any )?(?:pauses?|pausing|breaks?|gaps?)`,
  String.raw`(?:(?:do|does)(?: not|n't) (?:need|have)|not required|need not|needn't|no need|not necessarily)(?: to)?(?: be| run)? ${TOGETHER}`,
  String.raw`non-?consecutive`,
  String.raw`(?:можно|можем|может|могут) ${PAUSED_RU}`,
  String.raw`(?:с|с одной) пауз(?:ой|ами)`,
  String.raw`(?:пауз|перерыв)\p{L}* (?:вполне )?(?:допустим|возмож|разреш)\p{L}*`,
  String.raw`(?:не обязательно|необязательно)(?: \p{L}+)? подряд`,
  String.raw`любы[ех] (?:дв[ае]|двух|2)`,
  String.raw`(?:можна|можемо|може|можуть) ${PAUSED_UK}`,
  String.raw`(?:пауз|перерв)\p{L}* (?:цілком )?(?:допустим|можлив|дозволен|припустим)\p{L}*`,
  String.raw`(?:не обов'язково|необов'язково)(?: \p{L}+)? (?:поспіль|підряд)`,
  // "any of slots 2-5" is about slots; "any two", or "any" on its own, is about pauses.
  String.raw`будь-як(?:і|их)(?= (?:дв|2|годин)| ?(?:[.,;!)\n]|$))(?: (?:дві|двох|2)(?!\p{L}))?`,
)
const PAUSE_BAD = any(
  TOGETHER,
  String.raw`(?:without|no) (?:a |any )?(?:pauses?|pausing|breaks?|gaps?|interruptions?|interrupting|stopping)`,
  String.raw`(?:can not|cannot|can't|could not|couldn't|must not|mustn't|not able to|unable to|no longer) (?:survive a |survive |support |be )?${PAUSED}`,
  String.raw`(?:pauses?|pausing|breaks?|gaps?) (?:(?:is|are) not|isn't|aren't) \p{L}+`,
  String.raw`подряд|непрерывн\p{L}*`,
  String.raw`без (?:\p{L}+ )?(?:пауз|перерыв|останов|прерыван)\p{L}*`,
  String.raw`(?:нельзя|невозможно|не может|не можем|не могут) ${PAUSED_RU}`,
  String.raw`(?:пауз|перерыв)\p{L}* (?:не ?)(?:допуст|возмож|разреш)\p{L}*`,
  String.raw`поспіль|підряд|(?:безперервн|неперервн)\p{L}*`,
  String.raw`без (?:\p{L}+ )?(?:пауз|перерв|зупин|переривань)\p{L}*`,
  String.raw`(?:не можна|неможливо|не може|не можемо|не можуть) ${PAUSED_UK}`,
  String.raw`(?:пауз|перерв)\p{L}* (?:не ?)(?:допуст|можлив|дозвол|припуст)\p{L}*`,
)
// One pattern for both, so the longest phrase that starts first wins: "cannot pause and resume" is never
// read as "pause and resume", nor "need not be consecutive" as "consecutive".
const PAUSE = new RegExp(`${START}(?:(?<ok>${PAUSE_OK})|${PAUSE_BAD})${END}`, 'gu')

// --- slots ---

const SUFFIX = String.raw`(?:-?(?:st|nd|rd|th|го|му|й|я|м|ий|та|ї))?`
/** A bare digit, not a part of a date, a clock time, a price or a fraction. */
const SLOT = String.raw`(?<![\p{L}\d.:/$-])([1-6])${SUFFIX}(?![\p{L}\d:/%]|\.\d)`
const NOUN = String.raw`(?:(?:the )?(?:slots?|hours?)\s+|(?:слот|час|годин)\p{L}*\s+)?`
const TO = String.raw`\s*(?:(?:up )?to|through|thru|until|till|-|–|—|до|по)\s*${NOUN}`
// The second digit of "2-5" follows a dash, which SLOT does not allow.
const RANGE_TEXT = `${SLOT}${TO}([1-6])${SUFFIX}(?![\\p{L}\\d:/%-]|\\.\\d)`
const AND = String.raw`(?:\s*(?:[,&]|(?<!\p{L})(?:and|or|plus|also|as well as|и|или|а|также|плюс|і|й|та|або|також)(?!\p{L})))`
const LIST_TEXT = `${SLOT}(?:${AND}{1,3}\\s*(?:(?:in|on|в|у|во)\\s+)?${NOUN}${SLOT})+`

const RANGE = new RegExp(RANGE_TEXT, 'gu')
const LIST = new RegExp(LIST_TEXT, 'gu')
const LONE = new RegExp(SLOT, 'u')
const BETWEEN = new RegExp(`${START}(?:between|между|між) ${NOUN}([1-6]) (?:and|и|і|й|та) ${NOUN}([1-6])${END}`, 'gu')
/** "After slots 1 and 2" names the slots that do not work. */
const DEADLINE = new RegExp(
  `${START}(?:after|before|until|till|since|by|после|перед|до|к|після) ${NOUN}(?:${RANGE_TEXT}|${LIST_TEXT})`,
  'u',
)

/** "1 or 2 hours", "two full hours", "1–2 часа", "3 people": amounts, not slots. */
const COUNT = '(?:[1-9]|one|two|three|four|five|six|один|два|две|три|одна|дві|одну)'
const UNIT = any(
  'hours?|hrs?|h|minutes?|mins?|days?|weeks?|months?|people|persons?|runs?|times|demos?|gpus?|am|pm',
  'час(?:а|ов|ика)?|ч|минут\\p{L}*|мин|дн(?:я|ей)|недел\\p{L}*|раза?|человек\\p{L}*',
  'годин(?:а|и|у)?|год|хвилин\\p{L}*|хв|дні(?:в)?|тижн\\p{L}*|рази?|людей|люд(?:и|ини)',
)
const AMOUNT = new RegExp(
  `(?<![\\p{L}\\d])(?:(?:${COUNT}\\s*,\\s*){2,})?(?:(?:between )?${COUNT}\\s*(?:or|to|-|–|—|или|до|або|чи|and(?=.{1,6}hours))\\s*)?` +
    `${COUNT}[\\s-]*(?:(?:full|whole|more|extra|gpu|полных|целых|повних|повні|цілих)\\s+)?${UNIT}${END}`,
  'gu',
)

// --- what the text does with them ---

/** Searched for after the pause phrases are gone, so "cannot pause" does not count. */
const NEGATION = words(
  String.raw`not|cannot|cant|dont|doesnt|wont|\p{L}+n't|no|none|never|except|excluding|without|unless|avoid|outside`,
  'instead of|rather than|other than|apart from|all but|unavailable|unusable|useless|taken|busy|broken|offline',
  'не|нет|ни|нельзя|невозможно|кроме|без|исключая|помимо|вместо|занят\\p{L}*|(?:недоступ|неподход)\\p{L}*',
  'ні|нема|немає|неможливо|крім|окрім|замість|зайнят\\p{L}*',
)
const ONLY = words('only', 'just', 'только', 'лишь', 'лише', 'тільки')
const MORE = words('also|as well|additionally|in addition|too(?= ?(?:[.,!;]|$))', 'также|тоже|ещё|еще|дополнительно', 'також|теж|ще|додатково')
/** Where an older statement ends and a newer one begins. A bullet list is still one statement. */
const UPDATE = new RegExp(
  String.raw`\n+(?!\s*[-*•])|` +
    `${START}(?=(?:update|updated|correction|обновление|уточнение|апдейт|оновлення|уточнення) ?[:.—–-])|` +
    `(?<=[.!?;,] ?(?:but |но |а |але )?)(?=(?:now|теперь|тепер|зараз)${END})|` +
    `${START}(?=(?:now|теперь|тепер|зараз) (?:only|just|только|лишь|лише|тільки)${END})`,
  'u',
)

const has = (text: string, pattern: RegExp) => text.search(pattern) >= 0

function slotsIn(text: string): Set<number> {
  const found = new Set<number>()
  for (const [, from, to] of text.matchAll(RANGE)) for (let s = +from; s <= +to; s++) found.add(s)
  for (const [list] of text.matchAll(LIST)) for (const digit of list.match(/[1-6]/g)!) found.add(+digit)
  return found
}

/**
 * Prefills the manual editor when there is no LLM. A person always confirms the result, but may trust
 * it too much, so anything this cannot read for sure (negations, deadlines) gives null: an empty editor
 * is better than a confident wrong guess.
 * ponytail: only digits in ranges and lists count. A lone "slot 3" is usually a deadline or history, and
 * slots in words ("the last two") are left to the compiler.
 */
export function guessRules(text: string): Rules | null {
  const clean = text.toLowerCase().replace(/[’ʼ`]/g, "'").replace(/[^\S\n]+/g, ' ')
  // The later phrase wins. Silence means no pause, as in the compiler.
  const pause = [...clean.matchAll(PAUSE)].at(-1)
  const facts = clean
    .replace(PAUSE, ' ')
    .replace(AMOUNT, ' ')
    .replace(BETWEEN, '$1-$2')

  let found = new Set<number>()
  let unsure = false
  for (const [i, statement] of facts.split(UPDATE).entries()) {
    // An update replaces what was said before, unless it only adds to it.
    if (slotsIn(statement).size && (has(statement, ONLY) || !has(statement, MORE))) {
      found = new Set()
      unsure = false
    }
    if (has(statement, NEGATION) || has(statement, DEADLINE)) unsure = true
    for (const sentence of statement.split(/[.!?;](?=\s|$)/)) {
      const slots = slotsIn(sentence)
      if (slots.size && has(sentence, ONLY)) found = slots
      else for (const s of slots) found.add(s)
      // "Now only slot 5", "the feed runs until slot 6": something changed, and it is not clear what.
      if (!slots.size && has(sentence, LONE) && (i > 0 || has(sentence, ONLY))) unsure = true
    }
  }
  if (unsure || found.size === 0) return null
  return { eligible: SLOTS.filter((s) => found.has(s)), maxGap: pause?.groups!.ok ? null : 0 }
}
