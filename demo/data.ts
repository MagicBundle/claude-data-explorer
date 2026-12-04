// A small fictional Claude export, used by `npm run demo` and for the screenshots in the README.
// Everything here is invented. It follows the shapes of a real export closely enough to exercise
// every part of the app: thinking, web search, tool calls, attachments, projects, memory, artifacts.

type Obj = Record<string, unknown>;

const iso = (d: Date) => d.toISOString();
let seq = 0;
const id = (prefix: string) => `${prefix}-${String(++seq).padStart(4, '0')}`;

// ---- block helpers -------------------------------------------------------------------------

const text = (t: string, sources: string[] = []): Obj => ({
  type: 'text', text: t, citations: sources.map((url) => ({ details: { type: 'web_search_citation', url } })),
});
const think = (t: string, summary: string): Obj => ({ type: 'thinking', thinking: t, summaries: [{ summary }] });
const search = (query: string, results: [title: string, url: string, excerpt: string][]): Obj[] => {
  const tid = id('toolu');
  return [
    { type: 'tool_use', id: tid, name: 'web_search', message: `Searching the web: ${query}`, input: { query } },
    { type: 'tool_result', tool_use_id: tid, name: 'web_search', is_error: false,
      content: results.map(([title, url, excerpt]) => ({ type: 'knowledge', title, url, text: excerpt })) },
  ];
};
const tool = (name: string, input: Obj, output: string, isError = false): Obj[] => {
  const tid = id('toolu');
  return [
    { type: 'tool_use', id: tid, name, input },
    { type: 'tool_result', tool_use_id: tid, name, is_error: isError, content: [{ type: 'text', text: output }] },
  ];
};

type Turn = { who: 'human' | 'assistant'; blocks: Obj[]; attachments?: Obj[]; files?: Obj[] };
const you = (t: string, extra: Partial<Turn> = {}): Turn => ({ who: 'human', blocks: [text(t)], ...extra });
const claude = (...blocks: (Obj | Obj[])[]): Turn => ({ who: 'assistant', blocks: blocks.flat() });

function conversation(name: string, start: string, turns: Turn[], summary = ''): Obj {
  const uuid = id('conv');
  let at = new Date(start);
  let parent = '00000000-0000-4000-8000-000000000000';
  const chat_messages = turns.map((t) => {
    at = new Date(at.getTime() + (t.who === 'human' ? 7 : 1) * 60_000);
    const mid = id('msg');
    const m = {
      uuid: mid, sender: t.who, created_at: iso(at), updated_at: iso(at), parent_message_uuid: parent,
      text: t.blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n'),
      content: t.blocks, attachments: t.attachments ?? [], files: t.files ?? [],
    };
    parent = mid;
    return m;
  });
  return { uuid, name, summary, created_at: iso(new Date(start)), updated_at: iso(at), account: { uuid: 'demo-account' }, chat_messages };
}

// ---- conversations -------------------------------------------------------------------------

const detailed: Obj[] = [
  conversation('Sourdough starter rescue plan', '2026-10-28T08:12:00Z', [
    you('My starter smells like nail polish remover and has a grey liquid on top. I last fed it nine days ago. Is it dead?'),
    claude(
      think('Acetone smell plus a layer of hooch after nine days without feeding: classic hunger, not contamination. Pink or orange streaks would be the real warning sign. I should check current guidance on revival schedules before giving ratios.', 'Diagnosing a hungry starter'),
      search('sourdough starter acetone smell hooch revive', [
        ['Starter troubleshooting: smells and what they mean', 'https://example.org/baking/starter-smells', 'An acetone or solvent smell means the culture has run out of food and is producing more acetic compounds. It is not harmful. Pour off or stir in the liquid and feed.'],
        ['Reviving a neglected starter', 'https://example.org/baking/revive-starter', 'Discard all but a tablespoon, then feed at 1:5:5 twice a day at room temperature. Most starters double reliably again within three to five days.'],
        ['When to throw a starter away', 'https://example.org/baking/when-to-discard', 'Discard if you see pink, orange or fuzzy growth. Grey or brown liquid (hooch) is alcohol and is harmless.'],
      ]),
      text(`It is almost certainly alive, just very hungry. The grey liquid is *hooch* (alcohol from fermentation) and the solvent smell is what a starved culture produces. Neither is dangerous.

**Throw it away only if** you see pink, orange or fuzzy patches.

### Five-day rescue schedule

| Day | Morning | Evening | What to look for |
|---|---|---|---|
| 1 | Keep 10 g, feed 50 g flour + 50 g water | Repeat | Little activity is normal |
| 2 | Same | Same | A few bubbles, smell turning yoghurt-like |
| 3 | Same | Same | Rises by half |
| 4 | Same | Same | Doubles within 8 hours |
| 5 | Same | Bake test | Floats in water, domed top |

Use water at about 26 °C and keep the jar somewhere steady. A little wholemeal rye in the first two feeds (10 g of the 50 g) speeds things up.`,
        ['https://example.org/baking/starter-smells', 'https://example.org/baking/revive-starter', 'https://example.org/baking/when-to-discard']),
    ),
    you('Day 3 and it only rose by a third. Kitchen is 18 °C. Keep going or change something?'),
    claude(
      think('18 °C is the issue: activity roughly halves compared with 26 °C. Options: warmer spot, or lower ratio so it peaks sooner.', 'Adjusting for a cool kitchen'),
      text(`Keep going, and change one thing: **temperature**. At 18 °C the culture works at roughly half speed, so a third in a day is on track.

- Put the jar in the oven with only the light on (usually 24–27 °C). Leave a note on the door.
- Or feed at 1:2:2 instead of 1:5:5 for two days, so it reaches its peak before the next feed.

If it doubles within 8 hours on two consecutive feeds, it is ready to bake with.`),
    ),
  ], 'Diagnosed a neglected sourdough starter as hungry rather than dead, and set out a five-day feeding schedule adjusted for a cool kitchen.'),

  conversation('Photo renaming script in Python', '2026-11-09T19:40:00Z', [
    you('I have 4,000 photos named IMG_1234.JPG. I want them renamed to the date taken, like 2026-07-14_153012.jpg, without overwriting anything. Sample listing attached.', {
      attachments: [{ file_name: 'listing.txt', file_type: 'txt', file_size: 212,
        extracted_content: 'IMG_0412.JPG\nIMG_0413.JPG\nIMG_0413 (1).JPG\nIMG_0414.HEIC\nDSC00291.JPG\nIMG_0415.JPG' }],
    }),
    claude(
      think('Read EXIF DateTimeOriginal; fall back to file mtime. Collisions: same second from burst shots, so add a counter suffix. Must be a dry run by default. HEIC needs pillow-heif; mention it.', 'Planning a safe rename'),
      text(`Here is a script that defaults to a **dry run** and never overwrites: if two photos share a second, the later ones get \`_2\`, \`_3\`.

\`\`\`python
#!/usr/bin/env python3
"""Rename photos to their capture time. Dry run unless --apply is given."""
import argparse
from datetime import datetime
from pathlib import Path

from PIL import Image

EXIF_DATETIME_ORIGINAL = 36867


def taken_at(path: Path) -> datetime:
    try:
        with Image.open(path) as img:
            raw = img.getexif().get_ifd(0x8769).get(EXIF_DATETIME_ORIGINAL)
        if raw:
            return datetime.strptime(raw, "%Y:%m:%d %H:%M:%S")
    except Exception:
        pass
    return datetime.fromtimestamp(path.stat().st_mtime)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    taken: set[str] = set()
    for path in sorted(args.folder.iterdir()):
        if path.suffix.lower() not in {".jpg", ".jpeg", ".heic", ".png"}:
            continue
        stem = taken_at(path).strftime("%Y-%m-%d_%H%M%S")
        name, n = stem, 1
        while name in taken or (args.folder / f"{name}{path.suffix.lower()}").exists():
            n += 1
            name = f"{stem}_{n}"
        taken.add(name)
        target = path.with_name(f"{name}{path.suffix.lower()}")
        print(f"{path.name} -> {target.name}")
        if args.apply:
            path.rename(target)


if __name__ == "__main__":
    main()
\`\`\`

For the \`.HEIC\` files, install \`pillow-heif\` and add \`pillow_heif.register_heif_opener()\` at the top.`),
    ),
    you('Ran it on a copy of the folder. Here is what the dry run printed for the first few.'),
    claude(
      tool('bash_tool', { command: 'python3 rename_photos.py ~/Pictures/copy | head -6' },
        'IMG_0412.JPG -> 2026-07-14_153012.jpg\nIMG_0413.JPG -> 2026-07-14_153014.jpg\nIMG_0413 (1).JPG -> 2026-07-14_153014_2.jpg\nIMG_0414.HEIC -> 2026-07-14_153020.heic\nDSC00291.JPG -> 2026-07-13_091145.jpg\nIMG_0415.JPG -> 2026-07-14_153101.jpg'),
      text('That is the intended behaviour: the duplicate `IMG_0413 (1).JPG` shares a timestamp with the original and gets `_2` instead of overwriting it. When you are happy with the full listing, run it again with `--apply`.'),
    ),
  ], 'Wrote a dry-run-first Python script that renames photos to their capture time and handles collisions.'),

  conversation('Lisbon in four days', '2026-09-03T17:05:00Z', [
    you('Four days in Lisbon in mid October, two adults, we like food markets, tiles and walking, not clubs. One day trip is fine. Can you draft an itinerary?'),
    claude(
      search('Lisbon October weather opening hours tile museum Sintra day trip', [
        ['Museu Nacional do Azulejo: visiting', 'https://example.org/lisbon/azulejo-museum', 'Open Tuesday to Sunday, 10:00 to 18:00. Closed Mondays. Allow 90 minutes.'],
        ['Sintra by train from Rossio', 'https://example.org/lisbon/sintra-train', 'Trains leave Rossio every 20 to 30 minutes; the journey takes about 40 minutes. Go early: palaces are busiest from 11:00.'],
        ['Lisbon in October', 'https://example.org/lisbon/october', 'Daytime highs around 22 °C, with rain on roughly eight days of the month. Pack a light waterproof.'],
      ]),
      text(`Here is a draft that keeps each day in one part of the city, so you walk rather than commute.

| Day | Area | Morning | Afternoon | Evening |
|---|---|---|---|---|
| 1 | Alfama & Graça | Miradouro da Graça, wander down through Alfama | Tile museum (closed Mondays) | Dinner near Campo de Santa Clara |
| 2 | Baixa & Chiado | Market breakfast at Mercado da Ribeira | Bookshops and Carmo Convent | Sunset at Miradouro de São Pedro de Alcântara |
| 3 | Sintra | Early train from Rossio, Pena Palace first | Quinta da Regaleira | Back in Lisbon by 19:00 |
| 4 | Belém | Jerónimos Monastery | Riverside walk to MAAT | Pastéis, then pack |

Two practical notes: mid October is mild but showery, so carry a light waterproof; and Lisbon's hills are steep, so day 1 is deliberately downhill.`,
        ['https://example.org/lisbon/azulejo-museum', 'https://example.org/lisbon/sintra-train', 'https://example.org/lisbon/october']),
    ),
    you('We land on a Monday. Does that break day 1?'),
    claude(text('Yes: the tile museum is closed on Mondays. Swap days 1 and 2. Baixa and Chiado work well on an arrival day because everything is close together, and you then do Alfama and the museum on Tuesday.')),
  ], 'Drafted a four-day Lisbon itinerary organised by neighbourhood, then reordered it around a Monday museum closure.'),

  conversation('SQL: monthly cohort retention', '2026-08-19T10:22:00Z', [
    you('I need monthly cohort retention from an orders table: for each signup month, what share of customers ordered again in month +1, +2, and so on. Postgres. Schema attached.', {
      attachments: [{ file_name: 'schema.sql', file_type: 'sql', file_size: 301,
        extracted_content: 'CREATE TABLE customers (\n  id bigint PRIMARY KEY,\n  signed_up_at timestamptz NOT NULL\n);\n\nCREATE TABLE orders (\n  id bigint PRIMARY KEY,\n  customer_id bigint REFERENCES customers(id),\n  placed_at timestamptz NOT NULL,\n  total_cents integer NOT NULL\n);' }],
    }),
    claude(
      think('Cohort = date_trunc month of signed_up_at. Activity month offset = months between cohort and order month. Count distinct customers per (cohort, offset), divide by cohort size. Use a CTE for cohort sizes.', 'Structuring the cohort query'),
      text(`\`\`\`sql
WITH cohorts AS (
  SELECT id AS customer_id, date_trunc('month', signed_up_at) AS cohort
  FROM customers
),
activity AS (
  SELECT DISTINCT
    c.cohort,
    c.customer_id,
    (date_part('year', o.placed_at) - date_part('year', c.cohort)) * 12
      + date_part('month', o.placed_at) - date_part('month', c.cohort) AS month_offset
  FROM cohorts c
  JOIN orders o USING (customer_id)
),
sizes AS (
  SELECT cohort, count(*) AS customers FROM cohorts GROUP BY cohort
)
SELECT
  a.cohort::date,
  a.month_offset::int,
  count(*) AS active,
  round(100.0 * count(*) / s.customers, 1) AS retention_pct
FROM activity a
JOIN sizes s USING (cohort)
GROUP BY a.cohort, a.month_offset, s.customers
ORDER BY a.cohort, a.month_offset;
\`\`\`

Month 0 is the signup month itself, so it reads as "share who ordered at all in their first month", not 100 %. If you want it pinned to 100 %, define the cohort by first order instead of signup.`),
    ),
    you('Can you turn the result into a heatmap I can show the team?'),
    claude(
      tool('create_file', { path: 'retention-heatmap.html', description: 'Cohort retention heatmap' }, 'File created: retention-heatmap.html'),
      text('I have built it as an artifact: one row per signup month, one column per month since signup, shaded by retention. Paste your query result into the table at the top to update it.'),
    ),
  ], 'Wrote a Postgres cohort retention query and a heatmap artifact to present it.'),

  conversation('Why is DNS slow on my Raspberry Pi', '2026-06-11T21:15:00Z', [
    you('Every first request from my Pi takes about five seconds, then it is fast. Where do I start?'),
    claude(
      text('A five-second stall followed by normal speed is the signature of a DNS timeout: the first resolver does not answer, and the system waits out its default timeout before trying the next. Let us confirm.'),
      tool('bash', { command: 'cat /etc/resolv.conf && time getent hosts example.org' },
        'nameserver 192.168.1.250\nnameserver 192.168.1.1\n\n93.184.215.14   example.org\n\nreal\t0m5.021s\nuser\t0m0.002s\nsys\t0m0.004s'),
      tool('bash', { command: 'dig +time=2 +tries=1 @192.168.1.250 example.org' },
        ';; communications error to 192.168.1.250#53: timed out\n;; no servers could be reached', true),
      text(`Confirmed. The first nameserver, \`192.168.1.250\`, does not answer, so every lookup waits five seconds before falling back to the router.

Fix it at the source: that address is probably an old Pi-hole. Either bring it back, or remove it from your router's DHCP settings so devices stop being told to use it. As a stopgap on the Pi, add \`options timeout:1\` to \`/etc/resolv.conf\`.`),
    ),
  ]),

  conversation('Rust lifetimes with examples', '2026-04-22T07:50:00Z', [
    you('I keep getting "borrowed value does not live long enough". Can you explain lifetimes with small examples rather than theory?'),
    claude(text(`A lifetime is the stretch of code during which a reference is valid. The compiler's rule is simple: **a reference may not outlive what it points to.**

\`\`\`rust
fn main() {
    let r;
    {
        let x = 5;
        r = &x;      // r borrows x
    }                // x is dropped here
    println!("{r}"); // error: x does not live long enough
}
\`\`\`

The fix is to make the owner live at least as long as the borrower: move \`let x = 5;\` out of the inner block.

Annotations like \`'a\` do not change how long anything lives. They only *describe* a relationship so the compiler can check it:

\`\`\`rust
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() > b.len() { a } else { b }
}
\`\`\`

This says: the result is valid for as long as *both* inputs are.`)),
    you('So when do I actually need to write them?'),
    claude(text('When a function returns a reference and has more than one reference parameter, or when a struct holds a reference. In most other cases the compiler infers them. If you find yourself writing many, consider returning an owned value (`String` rather than `&str`) instead.')),
  ]),

  conversation('Garden planting calendar', '2026-03-08T09:30:00Z', [
    you('Mild-winter climate, last frost around mid March. I have two raised beds and want vegetables from May to October. What do I sow when?'),
    claude(
      think('Cool-season crops first, warm-season after last frost, succession sowing for salad. Keep it to what fits two beds.', 'Building a sowing calendar'),
      text(`Here is a calendar sized for two beds. Sow little and often for salad crops so they do not all mature in one week.

| Crop | Sow | Plant out | Harvest |
|---|---|---|---|
| Broad beans | Feb–Mar | direct | May–Jun |
| Lettuce (successional) | Mar–Aug | direct | May–Oct |
| Tomatoes | Mar (indoors) | mid May | Jul–Oct |
| French beans | May | direct | Jul–Sep |
| Courgettes | Apr (indoors) | late May | Jul–Oct |
| Chard | Apr | direct | Jun–Nov |

I have also made this an interactive calendar artifact: pick a month to see what to sow, plant and harvest.`),
    ),
  ]),

  conversation('Reading notes: The Dispossessed', '2026-02-14T20:05:00Z', [
    you('I just finished The Dispossessed. Help me organise my notes: I have scattered thoughts about walls, time, and whether Anarres is actually a utopia.'),
    claude(text(`Those three threads are the book's own structure, so they make a good outline.

1. **Walls.** The novel opens with a wall that is "ambiguous, two-faced". Track every wall: the spaceport, Shevek's study, the invisible ones of custom on Anarres.
2. **Time.** The chapters alternate between sequence and simultaneity, which is exactly what Shevek's physics tries to reconcile. The form argues the theme.
3. **The ambiguous utopia.** Anarres has no laws but strong social pressure. Ask of each scene: who is free here, and from what?

A useful closing question for your notes: does Shevek return home because Anarres is better, or because it can still be changed?`)),
  ]),
];

const quick: [title: string, date: string, question: string, answer: string][] = [
  ['Regex for ISO dates', '2026-11-18T11:02:00Z', 'Regex that matches 2026-11-18 but not 2026-13-40?', 'Use `^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$`. It rejects month 13 and day 40, though not 30 February: validate real dates with a date parser, not a regex.'],
  ['Git rebase or merge', '2026-11-02T14:30:00Z', 'When should I rebase and when should I merge?', 'Rebase your own unpublished branch to keep history linear; merge when the branch is shared, because rebasing rewrites commits other people may have based work on.'],
  ['Bike chain replacement interval', '2026-10-12T18:20:00Z', 'How often should I replace a bike chain?', 'Measure, do not count kilometres: replace at 0.5 % stretch on 11 and 12-speed chains, 0.75 % on older drivetrains. A chain checker costs less than a new cassette.'],
  ['Board game for six players', '2026-09-27T16:45:00Z', 'Six people, mixed experience, ninety minutes. What should we play?', 'Look for simultaneous turns so nobody waits: drafting games and cooperative games both hold six comfortably. Avoid anything with player elimination.'],
  ['LaTeX table overflows the margin', '2026-08-05T09:10:00Z', 'My table runs off the right edge of the page.', 'Use `tabularx` with an `X` column for the widest text so it wraps, or wrap the table in `\\resizebox{\\textwidth}{!}{...}` as a last resort, since that also shrinks the font.'],
  ['Budget spreadsheet formulas', '2026-07-21T08:40:00Z', 'How do I sum a column only for one category and one month?', 'Use `SUMIFS(amounts, categories, "Groceries", dates, ">="&start, dates, "<"&next_month)`. Keeping the month boundaries in cells makes the sheet reusable.'],
  ['Translate a recipe to metric', '2026-07-02T12:15:00Z', 'Convert 2 cups flour, 1 stick butter, 350 °F.', 'About 250 g plain flour (cups vary by how you fill them, so weigh when you can), 113 g butter, and 175 °C (160 °C fan).'],
  ['Standing desk ergonomics', '2026-05-30T13:25:00Z', 'What height should a standing desk be?', 'Elbows at roughly 90 degrees with relaxed shoulders, and the top of the screen at or slightly below eye level. Alternate sitting and standing rather than standing all day.'],
  ['Names for a ceramics studio', '2026-05-09T19:55:00Z', 'Name ideas for a small ceramics studio, warm and unpretentious.', 'A few directions: material (Slip & Stone), process (Second Firing), place (Kiln Lane). Say each aloud and check the domain before you fall for one.'],
  ['Meal prep for a week', '2026-04-06T17:35:00Z', 'Vegetarian meal prep for five weekday lunches, under an hour of cooking.', 'Cook one grain, roast one tray of vegetables and make one sauce on Sunday; combine them differently each day. Add something fresh at the end so day five does not taste like day one.'],
  ['Explain compound interest simply', '2026-01-25T10:05:00Z', 'Explain compound interest to a twelve-year-old.', 'You earn interest on your money, and then interest on that interest. It is slow at first and fast later, like a snowball that picks up more snow the bigger it gets.'],
];

export const conversations: Obj[] = [
  ...detailed,
  ...quick.map(([title, date, q, a]) => conversation(title, date, [you(q), claude(text(a))])),
];

// ---- projects, memory, design chat ---------------------------------------------------------

export const projects: Obj[] = [
  {
    uuid: 'proj-bakery', name: 'Home bakery log', description: 'Notes and experiments for weekend bread.',
    prompt_template: 'You are helping with home bread baking.\n\n- Give quantities in grams and temperatures in Celsius.\n- Assume a domestic oven and a cast-iron pot.\n- When something fails, suggest **one** change at a time.',
    created_at: '2026-03-01T09:00:00Z', updated_at: '2026-10-28T08:40:00Z', is_private: true, is_starter_project: false,
    creator: { uuid: 'demo-account', full_name: 'Demo User' },
    docs: [
      { uuid: 'doc-1', filename: 'starter-log.md', created_at: '2026-03-02T09:00:00Z',
        content: '# Starter log\n\n| Date | Feed ratio | Rise | Notes |\n|---|---|---|---|\n| 12 Oct | 1:5:5 | doubled in 6 h | Warm day |\n| 19 Oct | skipped | - | Away |\n| 28 Oct | 1:5:5 | one third | Acetone smell, hooch on top |\n' },
      { uuid: 'doc-2', filename: 'flour-suppliers.txt', created_at: '2026-04-10T09:00:00Z',
        content: 'Mill A: stoneground wholemeal, 5 kg bags, delivers Thursdays\nMill B: strong white 13% protein, collect only\nCorner shop: rye, small bags, expensive' },
    ],
  },
  {
    uuid: 'proj-lisbon', name: 'Lisbon trip', description: 'October city break planning.',
    prompt_template: '', created_at: '2026-09-01T12:00:00Z', updated_at: '2026-09-03T17:30:00Z', is_private: true, is_starter_project: false,
    creator: { uuid: 'demo-account', full_name: 'Demo User' },
    docs: [{ uuid: 'doc-3', filename: 'bookings.md', created_at: '2026-09-02T12:00:00Z',
      content: '# Bookings\n\n- Flights: Monday out, Friday back\n- Apartment: Graça, third floor, no lift\n- Sintra: buy palace tickets online the day before' }],
  },
];

export const memory: Obj = {
  account_uuid: 'demo-account',
  conversations_memory: '**Work**\n\nWrites SQL for a small online shop and prefers Postgres. Likes queries explained step by step.\n\n**Interests**\n\nBakes sourdough at weekends, grows vegetables in two raised beds, and is planning a trip to Lisbon in October.\n\n**Preferences**\n\nMetric units. Short answers first, detail on request.',
  memory_files: [
    { path: 'profile/preferences.md', updated_at: '2026-10-01T08:00:00Z', content: '# Preferences\n\n- Metric units, Celsius\n- Answer first, then the reasoning\n- Code examples in Python or SQL' },
    { path: 'projects/bakery/starter.md', updated_at: '2026-10-28T08:45:00Z', content: '# Sourdough starter\n\nKept at room temperature, fed 1:5:5. Kitchen runs cool (about 18 °C) from October. Neglected for nine days in late October and revived.' },
    { path: 'projects/lisbon/plan.md', updated_at: '2026-09-03T17:30:00Z', content: '# Lisbon\n\nFour days in mid October, arriving on a Monday. Interests: food markets, tiles, walking. One day trip to Sintra.' },
    { path: 'work/sql-style.md', updated_at: '2026-08-19T10:40:00Z', content: '# SQL style\n\nPostgres. Prefers CTEs over nested subqueries, lowercase keywords are fine, always alias aggregates.' },
    { path: 'hobbies/garden.md', updated_at: '2026-03-08T09:50:00Z', content: '# Garden\n\nTwo raised beds, mild winters, last frost mid March. Sows lettuce successionally from March to August.' },
  ],
};

export const designChat: Obj = {
  uuid: 'design-chat-1', title: 'Chat', created_at: '2026-05-10T10:00:00.000000+00:00', updated_at: '2026-05-10T10:20:00.000000+00:00',
  project: { uuid: 'design-proj-1', name: 'Ceramics studio poster' },
  messages: [
    { uuid: 'dmsg-1', role: 'user', created_at: '2026-05-10T10:00:00.000000+00:00',
      content: { id: 'dmsg-1', role: 'user', timestamp: '2026-05-10T10:00:00Z',
        content: 'Design an A3 poster for an open studio day at Kiln Lane Ceramics, Saturday 6 June. Warm, hand-made feel.',
        attachments: [{ id: 'att-1', name: 'brief.md', type: 'file', content: 'Palette: terracotta, cream, deep green.\nMust include: date, 10:00 to 16:00, free entry, address.' }] } },
    { uuid: 'dmsg-2', role: 'assistant', created_at: '2026-05-10T10:04:00.000000+00:00',
      content: { id: 'dmsg-2', role: 'assistant', timestamp: '2026-05-10T10:04:00Z', content: 'The poster is ready.', turnInputTokens: 1840,
        contentBlocks: [
          { type: 'thinking', text: 'A large serif headline over a simple vessel silhouette; details in a narrow column so the date reads from a distance.' },
          { type: 'tool_call', toolCall: { id: 'dc-1', name: 'write_file', type: 'add', input: { path: 'Poster.html', code: '<main class="poster"><h1>Open Studio</h1><p>Saturday 6 June · 10:00 to 16:00 · Free entry</p></main>' }, output: 'Created Poster.html' } },
          { type: 'tool_call', toolCall: { id: 'dc-2', name: 'edit_file', type: 'edit', input: { path: 'Poster.html', c_find: 'Open Studio', d_replace: 'Open Studio Day' }, output: 'Edited Poster.html (1 replacement)' } },
          { type: 'text', text: 'The poster is ready: a terracotta vessel on cream, with the headline **Open Studio Day** and the details in deep green beneath it.' },
        ] } },
    { uuid: 'dmsg-3', role: 'user', created_at: '2026-05-10T10:15:00.000000+00:00',
      content: { id: 'dmsg-3', role: 'user', timestamp: '2026-05-10T10:15:00Z', content: 'Lovely. Make the date bigger than the headline.' } },
    { uuid: 'dmsg-4', role: 'assistant', created_at: '2026-05-10T10:16:00.000000+00:00',
      content: { id: 'dmsg-4', role: 'assistant', timestamp: '2026-05-10T10:16:00Z', content: 'Done.',
        contentBlocks: [
          { type: 'tool_call', toolCall: { id: 'dc-3', name: 'edit_file', type: 'edit', input: { path: 'Poster.html', c_find: '<p>Saturday 6 June', d_replace: '<p class="date">Saturday 6 June' }, output: 'Edited Poster.html (1 replacement)' } },
          { type: 'text', text: 'Done. The date is now the largest element, with the headline above it at about two thirds of its size.' },
        ] } },
  ],
};

// ---- artifacts -----------------------------------------------------------------------------

const calendarHtml = (title: string, withFilter: boolean) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { font: 15px/1.5 Georgia, serif; margin: 0; padding: 32px; background: #f7f3ea; color: #2b2a26; }
  h1 { font-size: 28px; margin: 0 0 4px; } p.sub { color: #6d6a60; margin: 0 0 20px; }
  .months { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
  .months button { font: inherit; padding: 4px 12px; border: 1px solid #c9c2b0; background: #fff; border-radius: 999px; cursor: pointer; }
  .months button.on { background: #3f6b4f; color: #fff; border-color: #3f6b4f; }
  table { border-collapse: collapse; width: 100%; background: #fff; }
  th, td { padding: 8px 12px; border-bottom: 1px solid #e6e0d1; text-align: left; }
  th { font: 600 12px/1 system-ui, sans-serif; text-transform: uppercase; letter-spacing: .05em; color: #6d6a60; }
  .bar { display: flex; gap: 2px; } .bar i { width: 18px; height: 14px; border-radius: 2px; background: #ece7da; }
  .bar i.sow { background: #d9a441; } .bar i.harvest { background: #3f6b4f; } tr.dim { opacity: .25; }
  .key { margin-top: 14px; font: 12px system-ui, sans-serif; color: #6d6a60; } .key b { display: inline-block; width: 12px; height: 12px; border-radius: 2px; vertical-align: -1px; margin: 0 4px 0 12px; }
</style></head><body>
<h1>${title}</h1><p class="sub">Two raised beds · last frost mid March</p>
${withFilter ? '<div class="months" id="months"></div>' : ''}
<table><thead><tr><th>Crop</th><th>Jan to Dec</th></tr></thead><tbody id="rows"></tbody></table>
<p class="key"><b style="background:#d9a441"></b>sow or plant <b style="background:#3f6b4f"></b>harvest</p>
<script>
  const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const crops = [
    ['Broad beans', [1,2], [4,5]], ['Lettuce', [2,3,4,5,6,7], [4,5,6,7,8,9]], ['Tomatoes', [2,4], [6,7,8,9]],
    ['French beans', [4], [6,7,8]], ['Courgettes', [3,4], [6,7,8,9]], ['Chard', [3], [5,6,7,8,9,10]],
  ];
  const rows = document.getElementById('rows');
  function draw(month) {
    rows.innerHTML = '';
    for (const [name, sow, harvest] of crops) {
      const tr = document.createElement('tr');
      if (month !== null && !sow.includes(month) && !harvest.includes(month)) tr.className = 'dim';
      tr.innerHTML = '<td>' + name + '</td><td><span class="bar">' +
        M.map((_, i) => '<i class="' + (sow.includes(i) ? 'sow' : harvest.includes(i) ? 'harvest' : '') + '"></i>').join('') + '</span></td>';
      rows.appendChild(tr);
    }
  }
  const box = document.getElementById('months');
  if (box) M.forEach((m, i) => {
    const b = document.createElement('button'); b.textContent = m;
    b.onclick = () => { const on = b.classList.contains('on'); box.querySelectorAll('button').forEach(x => x.classList.remove('on')); if (!on) b.classList.add('on'); draw(on ? null : i); };
    box.appendChild(b);
  });
  draw(null);
</script></body></html>`;

const heatmapHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Cohort retention</title>
<style>
  body { font: 14px/1.4 system-ui, sans-serif; margin: 0; padding: 28px; color: #1f2430; }
  h1 { font-size: 22px; margin: 0 0 16px; } table { border-collapse: separate; border-spacing: 3px; }
  th { font-weight: 500; color: #667; font-size: 12px; padding: 4px 8px; text-align: right; }
  td { width: 54px; height: 34px; text-align: center; border-radius: 4px; font-variant-numeric: tabular-nums; font-size: 12px; }
</style></head><body><h1>Monthly cohort retention (%)</h1><table id="t"></table>
<script>
  const data = { 'Jan': [62,41,35,31,28,26], 'Feb': [58,39,33,29,27], 'Mar': [65,44,38,34], 'Apr': [61,40,36], 'May': [67,46], 'Jun': [64] };
  const t = document.getElementById('t');
  t.innerHTML = '<tr><th></th>' + [0,1,2,3,4,5].map(m => '<th>+' + m + '</th>').join('') + '</tr>';
  for (const [cohort, row] of Object.entries(data)) {
    t.innerHTML += '<tr><th>' + cohort + '</th>' + row.map(v =>
      '<td style="background:rgba(37,99,180,' + (v / 80).toFixed(2) + ');color:' + (v > 45 ? '#fff' : '#1f2430') + '">' + v + '</td>').join('') + '</tr>';
  }
</script></body></html>`;

const meta = (aid: string, kind: string, updated: string, versions: [vid: string, title: string, description: string, created: string][]) =>
  JSON.stringify({ id: aid, kind, visibility: 'private', owner_account: 'demo-account', updated_at: updated, active_version: versions[versions.length - 1][0],
    versions: versions.map(([vid, title, description, created_at]) => ({ id: vid, title, description, created_at })) });

/** Artifact files keyed by their path inside the export's archives. */
export const artifactFiles: Record<string, string> = {
  'artifacts/art-calendar/artifact.json': meta('art-calendar', 'artifact', '2026-03-09T10:00:00Z', [
    ['v1', 'Planting calendar', 'A year of sowing and harvesting for two raised beds.', '2026-03-08T09:40:00Z'],
    ['v2', 'Planting calendar', 'A year of sowing and harvesting for two raised beds. Pick a month to see what needs doing.', '2026-03-09T10:00:00Z'],
  ]),
  'artifacts/art-calendar/versions/v1.html': calendarHtml('Planting calendar', false),
  'artifacts/art-calendar/versions/v2.html': calendarHtml('Planting calendar', true),
  'artifacts/art-calendar/artifact_comments.json': JSON.stringify({ threads: [
    { resolved: true, created_at: '2026-03-08T12:00:00Z', comments: [
      { text: 'Can I click a month to see only what is relevant then?', author_role: 'owner', created_at: '2026-03-08T12:00:00Z' },
      { text: 'Added in version 2: pick a month and the other crops fade out.', author_role: 'claude', created_at: '2026-03-09T10:00:00Z' }] },
  ] }),
  'artifacts/art-calendar/data/documents.json': JSON.stringify({ documents: [
    { collection: 'notes', id: 'note-1', data: { crop: 'Tomatoes', note: 'Moved outside 16 May', rating: 4 }, created_at: '2026-05-16T18:00:00Z', updated_at: '2026-05-16T18:00:00Z' },
    { collection: 'notes', id: 'note-2', data: { crop: 'Lettuce', note: 'Third sowing bolted in the heat', rating: 2 }, created_at: '2026-07-20T18:00:00Z', updated_at: '2026-07-20T18:00:00Z' },
  ] }, null, 2),

  'artifacts/art-heatmap/artifact.json': meta('art-heatmap', 'artifact', '2026-08-19T10:50:00Z', [
    ['v1', 'Cohort retention heatmap', 'Monthly signup cohorts by months since signup, shaded by retention.', '2026-08-19T10:50:00Z'],
  ]),
  'artifacts/art-heatmap/versions/v1.html': heatmapHtml,

  'artifacts/art-guide/artifact.json': meta('art-guide', 'page', '2026-10-28T09:00:00Z', [
    ['p1', 'Sourdough troubleshooting guide', 'What each starter symptom means and what to change.', '2026-10-28T09:00:00Z'],
  ]),
  'artifacts/art-guide/page.md': `# Sourdough troubleshooting guide

A starter tells you what it needs by smell, colour and how fast it rises. Change **one** thing at a time.

## Symptoms

| What you see | What it means | What to do |
|---|---|---|
| Grey or brown liquid on top | Hooch: it is hungry | Stir in or pour off, then feed |
| Smells of nail polish remover | Starved, producing acetic compounds | Feed twice a day for three days |
| Rises slowly | Too cold, or too much water | Move to 24–27 °C, or feed 1:2:2 |
| Pink, orange or fuzzy patches | Contamination | Discard and start again |

## A reliable routine

1. Keep 10 g of starter.
2. Add 50 g flour and 50 g water at about 26 °C.
3. Mark the level with a rubber band.
4. Feed again when it has doubled and just begun to fall.

> A starter that doubles within eight hours on two consecutive feeds is ready to bake with.
`,
  'artifacts/art-guide/comments.json': JSON.stringify([
    { quoted_text: 'Move to 24–27 °C', resolved: false, tab: 'main', comments: [{ body: 'Oven with the light on works for this.', created_at: '2026-10-29T08:00:00Z' }] },
  ]),

  'artifacts/art-lisbon/artifact.json': meta('art-lisbon', 'page', '2026-09-03T17:40:00Z', [
    ['p1', 'Lisbon in four days', 'Day-by-day itinerary organised by neighbourhood.', '2026-09-03T17:40:00Z'],
  ]),
  'artifacts/art-lisbon/page.md': `# Lisbon in four days

Arriving Monday, leaving Friday. Each day stays in one part of the city.

- **Monday: Baixa and Chiado.** Market breakfast, bookshops, sunset at São Pedro de Alcântara.
- **Tuesday: Alfama and Graça.** Start at the top and walk down. Tile museum in the afternoon.
- **Wednesday: Sintra.** Early train from Rossio. Pena Palace first, then Quinta da Regaleira.
- **Thursday: Belém.** Monastery, riverside walk, pastéis.

Pack a light waterproof: mid October is mild but showery.
`,
  'artifacts/art-lisbon/comments.json': '[]',
};
