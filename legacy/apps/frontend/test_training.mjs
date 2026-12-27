import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDeck,
  followUp,
  followUps,
  grade,
  hintFor,
  makeIndex,
  normalize,
  outcome,
  planQuestions,
  promptFor,
  prepareWord,
  practicePool,
  resolveQuestion,
  supports,
} from "./src/vocabulary/training.ts";

const word = (id, term, translation, extras = {}) => ({
  id,
  term,
  translation,
  revision: 1,
  definition: "",
  examples: [],
  aliases: [],
  visible_to_student: true,
  ...extras,
});
const settings = { format: "mixed", direction: "en", limit: 10 };
const random = () => 0.21;
const quick = word(1, "quick", "быстрый", { aliases: ["rapid"] });
const fast = word(2, "fast", "БЫСТРЫЙ");
const short = word(3, "short", "короткий");
const slow = word(4, "slow", "медленный");
const hidden = word(5, "swift", "быстрый", { visible_to_student: false });

test("cloze uses one complete word or multi-word phrase and hides aliases", () => {
  const entry = word(1, "catch up", "наверстать", {
    aliases: ["get up to speed"],
    examples: [
      "Catch up!",
      "Catch up twice, catch up now.",
      "Catch up ___",
      "Catch up to get up to speed.",
      "Let's CATCH   UP after work.",
    ],
  });
  assert.equal(prepareWord(entry).context, "Let's ___ after work.");
  assert.equal(
    prepareWord(
      word(2, "run", "", {
        examples: [
          "The runner is coming.",
          "A run-down house.",
          "I saw Run's car.",
        ],
      }),
    ).context,
    "",
  );
  assert.equal(
    prepareWord(word(3, "C++", "", { examples: ["Learn C++ this week."] }))
      .context,
    "Learn ___ this week.",
  );
});

test("single quotes do not reveal answers or split contractions", () => {
  const item = prepareWord(
    word(1, "go", "", {
      definition: "The verb ‘go’ describes movement.",
      examples: ["We go now. Say 'go'!", "Say ‘go’ now."],
    }),
  );
  assert.equal(item.definition, "");
  assert.equal(item.context, "Say '___' now.");
  assert.equal(
    prepareWord(word(2, "can", "", { examples: ["I can't"] })).context,
    "",
  );
});

test("a definition or an unambiguous context works without translation", () => {
  const words = [
    word(1, "instead", "", { definition: "As an alternative." }),
    word(2, "dive", "", { examples: ["They dive in the sea."] }),
    word(3, "horse", "", { aliases: ["pony"], definition: "A small pony." }),
    word(4, "test", "", { definition: "A TEST of skills." }),
    word(5, "shelf", ""),
  ];
  const index = makeIndex(words);
  const { available } = practicePool(index, words);
  const deck = buildDeck(index, available, settings, true, random);
  assert.deepEqual(
    deck.map((q) => q.mode),
    ["definition", "context"],
  );
  assert.ok(!supports(index, available[0], "cards", "en"));
  assert.ok(!supports(index, available[0], "mixed", "ru"));
  assert.equal(followUp(deck[1], available[1]).mode, "context");
  assert.equal(
    buildDeck(
      index,
      available,
      { ...settings, format: "definition", direction: "ru" },
      true,
    )[0].direction,
    "en",
  );
});

test("choice uses other visible words across filters without also offering a valid answer", () => {
  const pool = [
    quick,
    fast,
    short,
    slow,
    hidden,
    word(6, "rapid", "стремительный"),
    word(7, " SLOW ", "неторопливый"),
    word(8, "slowly", ""),
  ];
  const index = makeIndex(pool);
  const { queue } = practicePool(index, [quick, hidden]);
  const [q] = buildDeck(
    index,
    queue,
    { ...settings, format: "choice" },
    true,
    random,
  );
  assert.deepEqual(
    queue.map((i) => i.word.id),
    [1],
  );
  const { item, choices } = resolveQuestion(index, q, true);
  assert.deepEqual(choices.map((c) => c.toLowerCase().trim()).sort(), [
    "quick",
    "short",
    "slow",
  ]);
  for (const answer of ["  QUICK  ", "fast", "Rapid"])
    assert.ok(grade(index, item, q, answer).correct);
  assert.equal(grade(index, item, q, "swift").correct, false);
  assert.deepEqual(grade(index, item, q, "quik"), {
    correct: false,
    typo: false,
    alternative: false,
  });
  assert.equal(resolveQuestion(makeIndex([quick]), q, false), undefined);
});

test("the reverse direction handles homonyms, accents, case, and full translations", () => {
  const pool = [
    word(1, "bank", "берег реки"),
    word(2, "Bank", "банк"),
    short,
    slow,
  ];
  const index = makeIndex(pool);
  const source = practicePool(index, [pool[0]]).available;
  const [q] = buildDeck(
    index,
    source,
    { ...settings, format: "choice", direction: "ru" },
    true,
    random,
  );
  const { item, choices } = resolveQuestion(index, q, true);
  assert.ok(!choices.includes("банк"));
  assert.ok(grade(index, item, q, "БЕРЕГ   реки").correct);
  assert.ok(grade(index, item, q, "банк").correct);
  assert.ok(!grade(index, item, q, "реки").correct);
  assert.equal(followUp(q, item).direction, "en");
  assert.equal(followUp(q, item).mode, "write");
});

test("same definition and same masked sentence accept all visible variants", () => {
  const template = { definition: "A low temperature." };
  const items = [
    word(1, "cold", "", { ...template, examples: ["It is cold outside."] }),
    word(2, "chilly", "", {
      ...template,
      examples: ["It is chilly outside."],
      aliases: ["cool"],
    }),
  ];
  const index = makeIndex(items);
  const first = index.items.get(1);
  for (const format of ["context", "definition"]) {
    const [q] = buildDeck(index, [first], { ...settings, format }, true);
    for (const answer of ["cold", "Chilly", "cool"])
      assert.ok(grade(index, first, q, answer).correct);
  }
});

test("a later usable example also contributes alternatives to another cloze", () => {
  const words = [
    word(1, "run", "", { examples: ["I run daily."] }),
    word(2, "jog", "", {
      examples: ["We jog every morning.", "I jog daily."],
      aliases: ["trot"],
    }),
    word(3, "sprint", "", {
      visible_to_student: false,
      examples: ["I sprint daily."],
    }),
  ];
  const index = makeIndex(words);
  const { queue } = practicePool(index, words);
  const [a, b] = buildDeck(
    index,
    queue,
    { ...settings, format: "context" },
    true,
  );
  assert.equal(queue[0].context, "I ___ daily.");
  assert.equal(queue[1].context, "We ___ every morning.");
  for (const answer of ["run", "jog", "trot"]) {
    const result = grade(index, queue[0], a, answer);
    assert.ok(result.correct);
    assert.equal(result.alternative, answer !== "run");
  }
  assert.equal(grade(index, queue[0], a, "sprint").correct, false);
  assert.equal(grade(index, queue[1], b, "run").correct, false);
});

test("an uncertain choice can be retried after a distractor disappears", () => {
  const words = [quick, slow];
  const index = makeIndex(words);
  const [q] = buildDeck(
    index,
    practicePool(index, words).queue,
    settings,
    true,
  );
  assert.equal(q.mode, "choice");
  for (const target of [
    quick,
    { ...quick, review: { revision: 1, due: false } },
  ]) {
    const updated = makeIndex([target]);
    assert.equal(resolveQuestion(updated, q, true), undefined);
    const retry = resolveQuestion(updated, q, true, true);
    assert.ok(retry);
    assert.deepEqual(retry.choices, ["quick"]);
    assert.ok(!JSON.stringify(retry).includes(slow.term));
  }
  for (const changed of [{ revision: 2 }, { visible_to_student: false }]) {
    assert.equal(
      resolveQuestion(
        makeIndex([{ ...quick, ...changed }, slow]),
        q,
        true,
        true,
      ),
      undefined,
    );
  }
});

test("hyphen variants and invisible characters cannot produce duplicate buttons or partial clozes", () => {
  const words = [
    word(1, "check-in", "регистрация"),
    word(2, "check\u2011in", "прибытие"),
    word(3, "catch up", "наверстать"),
    word(4, "catch\u200b up", "догнать"),
    word(5, "check", "проверить", { examples: ["Please re\u2011check it."] }),
  ];
  const index = makeIndex(words);
  const { queue } = practicePool(index, words);
  assert.equal(queue[4].context, "");
  const deck = buildDeck(
    index,
    queue,
    { ...settings, format: "choice" },
    true,
    random,
  );
  for (const q of deck) {
    const { choices } = resolveQuestion(index, q, true);
    assert.deepEqual(choices.map(normalize).sort(), [
      "catch up",
      "check",
      "check-in",
    ]);
  }
  assert.ok(grade(index, queue[0], deck[0], words[1].term).correct);
  assert.ok(grade(index, queue[2], deck[2], words[3].term).correct);
});

test("follow-ups keep distinguishing clues and collapse indistinguishable prompts", () => {
  for (const words of [
    [{ ...quick, examples: ["A quick reply helps."] }, fast],
    [fast, { ...quick, examples: ["A quick reply helps."] }],
    [quick, fast],
  ]) {
    const index = makeIndex(words);
    const { queue } = practicePool(index, words);
    const reversed = buildDeck(
      index,
      queue,
      { ...settings, direction: "ru" },
      true,
    );
    assert.equal(reversed.length, 2);
    for (const deck of [reversed, buildDeck(index, queue, settings, true)]) {
      const repeats = followUps(index, deck);
      const prompts = repeats.map((q) =>
        normalize(
          promptFor(resolveQuestion(index, q, false).item, q.mode, q.direction),
        ),
      );
      assert.equal(new Set(prompts).size, repeats.length);
      assert.deepEqual(
        prompts.sort(),
        words.some((w) => w.examples.length)
          ? ["a ___ reply helps.", "быстрый"]
          : ["быстрый"],
      );
      assert.ok(!JSON.stringify(repeats).includes("reply"));
    }
  }
});

test("the main round and quick review use distinct examples in either order", () => {
  const words = [
    word(1, "quick", "", {
      examples: ["It is quick.", "A quick reply helps."],
    }),
    word(2, "fast", "", { examples: ["It is fast."] }),
  ];
  const index = makeIndex(words);
  const { queue } = practicePool(index, words);
  for (const format of ["context", "mixed"]) {
    const config = { ...settings, format, limit: 5 };
    assert.equal(planQuestions(index, queue, config).length, 2);
    for (const scheduled of [true, false]) {
      const deck = buildDeck(index, queue, config, scheduled, random);
      for (const questions of [deck, followUps(index, deck)]) {
        assert.deepEqual(questions.map((q) => q.id).sort(), [1, 2]);
        assert.ok(!JSON.stringify(questions).includes("reply"));
        for (const q of questions) {
          const { item } = resolveQuestion(index, q, scheduled);
          assert.equal(q.mode, "context");
          assert.equal(q.example, q.id === 1 ? 1 : 0);
          assert.equal(
            promptFor(item, q.mode, q.direction),
            q.id === 1 ? "A ___ reply helps." : "It is ___.",
          );
          assert.equal(grade(index, item, q, "fast").correct, q.id === 2);
          assert.equal(grade(index, item, q, "quick").correct, true);
          assert.equal(grade(index, item, q, "quick").alternative, q.id === 2);
        }
      }
    }
  }
});

test("cloze planning skips unsafe examples and keeps original example indices", () => {
  const words = [
    {
      ...quick,
      examples: [
        "It is quick.",
        "Quick, rapid!",
        "Quick, quick!",
        "A quick reply helps.",
      ],
    },
    { ...fast, examples: ["It is fast."] },
  ];
  const index = makeIndex(words);
  const { queue } = practicePool(index, words);
  const config = { ...settings, format: "context" };
  const deck = buildDeck(index, queue, config, true);
  assert.equal(deck.length, 2);
  const [first] = deck;
  assert.equal(first.example, 3);
  for (const example of [1, 2, 4]) {
    assert.equal(
      resolveQuestion(index, { ...first, example }, true),
      undefined,
    );
  }
  const [repeat] = followUps(index, [first]);
  assert.equal(
    resolveQuestion(index, repeat, false).item.context,
    "A ___ reply helps.",
  );
  assert.equal(repeat.example, 3);
});

test("one edit in a long word gives feedback, never a successful grade", () => {
  const words = [
    quick,
    word(2, "don't forget", "не забыть"),
    word(3, "café", "кафе"),
  ];
  const index = makeIndex(words);
  const source = practicePool(index, words).available;
  const deck = buildDeck(index, source, { ...settings, format: "write" }, true);
  for (const typo of ["quik", "quiick", "qvick", "qucik"])
    assert.deepEqual(grade(index, source[0], deck[0], typo), {
      correct: false,
      typo: true,
      alternative: false,
    });
  for (const wrong of ["quite", "", "pink"])
    assert.deepEqual(grade(index, source[0], deck[0], wrong), {
      correct: false,
      typo: false,
      alternative: false,
    });
  assert.ok(grade(index, source[1], deck[1], " DON’T  forget ").correct);
  assert.ok(grade(index, source[2], deck[2], "cafe\u0301").correct);
  assert.equal(grade(index, source[2], deck[2], "cafe").typo, false);
  assert.equal(hintFor("don't forget"), "d··'· ······");
});

test("scheduled order puts the oldest due first. The free pool also includes later words", () => {
  const reviewed = (w, due_on, due) => ({
    ...w,
    review: { revision: 1, due_on, due },
  });
  const words = [
    quick,
    reviewed({ ...fast, translation: "скорый" }, "2027-01-02", true),
    reviewed(short, "2027-01-03", false),
    reviewed(slow, "2027-01-01", true),
    hidden,
  ];
  const index = makeIndex(words);
  const { available, fresh, later, queue } = practicePool(index, words);
  assert.deepEqual(
    queue.map((i) => i.word.id),
    [4, 2, 1],
  );
  assert.equal(fresh.length, 1);
  assert.equal(later.length, 1);
  const deck = buildDeck(
    index,
    available,
    { ...settings, format: "cards" },
    false,
    random,
  );
  assert.deepEqual(deck.map((q) => q.id).sort(), [1, 2, 3, 4]);
  assert.deepEqual(
    available.map((i) => i.word.id),
    [1, 2, 3, 4],
  );
});

test("mixed practice adapts to a small pool, rotates formats and honours the cap", () => {
  const single = makeIndex([quick]);
  const only = practicePool(single, [quick]).available;
  assert.equal(buildDeck(single, only, settings, true)[0].mode, "write");
  assert.deepEqual(
    buildDeck(single, only, { ...settings, format: "choice" }, true),
    [],
  );
  const words = Array.from({ length: 24 }, (_, i) =>
    word(i + 1, "word" + i, "слово" + i, {
      definition: "A description " + i,
      examples: ["There is word" + i + " here."],
    }),
  );
  const index = makeIndex(words);
  const { queue } = practicePool(index, words);
  for (const limit of [5, 10, 20]) {
    const deck = buildDeck(index, queue, { ...settings, limit }, true, random);
    assert.equal(new Set(deck.map((q) => q.id)).size, limit);
    assert.deepEqual(
      deck.slice(0, 4).map((q) => q.mode),
      ["choice", "write", "definition", "context"],
    );
    assert.equal(deck[0].choices.length, 4);
  }
});

test("a card is invalidated on withdrawal, edit or another recorded attempt", () => {
  const index = makeIndex([quick]);
  const [q] = buildDeck(
    index,
    practicePool(index, [quick]).queue,
    settings,
    true,
  );
  assert.ok(!JSON.stringify(q).includes(quick.term));
  for (const changes of [{ visible_to_student: false }, { revision: 2 }]) {
    assert.equal(
      resolveQuestion(makeIndex([{ ...quick, ...changes }]), q, false),
      undefined,
    );
  }
  const after = makeIndex([
    { ...quick, review: { revision: 1, due: false, due_on: "2031-02-01" } },
  ]);
  assert.equal(resolveQuestion(after, q, true), undefined);
  assert.ok(resolveQuestion(after, q, false));
});

test("mixed English to Russian practice alternates modes even when every word is due", () => {
  const words = [quick, short, slow, fast].map((w) => ({
    ...w,
    review: { revision: 1, due_on: "2031-02-01", due: true },
  }));
  const index = makeIndex(words);
  const deck = buildDeck(
    index,
    practicePool(index, words).queue,
    { ...settings, direction: "ru" },
    true,
    random,
  );
  assert.deepEqual(
    deck.map((q) => q.mode),
    ["write", "choice", "write", "choice"],
  );
});

test("Russian translations for an English alias are accepted, never used as distractors", () => {
  const rapid = word(6, "rapid", "стремительный", { aliases: ["quick"] });
  const first = word(1, "quick", "быстрый");
  const pool = [first, rapid, slow];
  const index = makeIndex(pool);
  const [a, b] = buildDeck(
    index,
    practicePool(index, pool).queue,
    { ...settings, format: "choice", direction: "ru" },
    true,
    random,
  );
  assert.ok(grade(index, index.items.get(1), a, rapid.translation).correct);
  assert.ok(
    !resolveQuestion(index, a, true).choices.includes(rapid.translation),
  );
  assert.ok(!grade(index, index.items.get(6), b, first.translation).correct);
});

test("a cloze preserves partial matches and remembers which example to show in feedback", () => {
  const { context, example } = prepareWord(
    word(1, "run", "бежать", {
      examples: ["The runner is coming.", "run-run", "Can a runner run here?"],
    }),
  );
  assert.equal(context, "Can a runner ___ here?");
  assert.equal(example, 2);
});

test("the setup count and deck share one normalized prompt per question in both directions", () => {
  for (const [direction, words] of [
    ["en", [quick, fast, slow]],
    ["ru", [word(1, "bank", "берег"), word(2, "BANK", "банк"), slow]],
  ]) {
    const index = makeIndex(words);
    const { queue } = practicePool(index, words);
    for (const format of ["write", "choice", "cards", "mixed"]) {
      const config = { ...settings, format, direction };
      assert.equal(planQuestions(index, queue, config).length, 2);
      for (const scheduled of [true, false]) {
        const deck = buildDeck(index, queue, config, scheduled, random);
        assert.equal(deck.length, 2);
        const cues = deck.map((q) =>
          promptFor(index.items.get(q.id), q.mode, q.direction).toLowerCase(),
        );
        assert.equal(new Set(cues).size, 2);
      }
    }
  }
});

test("mixed practice can use a definition or cloze even on the first of two synonyms", () => {
  for (const [format, extra] of [
    ["definition", { definition: "Moving with great speed." }],
    ["context", { examples: ["A quick reply is welcome."] }],
  ]) {
    const rich = { ...quick, ...extra };
    for (const words of [
      [rich, fast],
      [fast, rich],
    ]) {
      const index = makeIndex(words);
      const { queue } = practicePool(index, words);
      const deck = buildDeck(index, queue, settings, true);
      assert.equal(deck.length, 2);
      assert.equal(deck.find((q) => q.id === rich.id).mode, format);
      assert.equal(deck.find((q) => q.id === fast.id).mode, "write");
    }
  }
});

test("identical definitions and examples collapse, with distinct terms graded as alternatives", () => {
  const words = [
    word(1, "cold", "", {
      definition: "A low temperature.",
      examples: ["It is cold outside."],
    }),
    word(2, "chilly", "", {
      definition: "A LOW temperature.",
      examples: ["It is chilly outside."],
    }),
  ];
  const index = makeIndex(words);
  const { queue } = practicePool(index, words);
  for (const format of ["definition", "context"]) {
    const deck = buildDeck(index, queue, { ...settings, format }, true);
    assert.equal(deck.length, 1);
    const result = grade(index, queue[0], deck[0], "chilly");
    assert.deepEqual(result, { correct: true, alternative: true, typo: false });
  }
  assert.equal(planQuestions(index, queue, settings).length, 2);
});

test("synonyms from other entries receive a separate result, not an independent recall", () => {
  const entries = [quick, fast];
  const index = makeIndex(entries);
  const [item] = practicePool(index, entries).queue;
  const [question] = buildDeck(
    index,
    [item],
    { ...settings, format: "write" },
    true,
  );
  for (const [answer, alternative] of [
    ["quick", false],
    [" RAPID ", false],
    ["fast", true],
  ]) {
    const result = grade(index, item, question, answer);
    assert.ok(result.correct);
    assert.equal(result.alternative, alternative);
    assert.deepEqual(
      outcome(question, true, false, { ...result, assisted: false }),
      { bucket: alternative ? "alternative" : "right", repeat: false },
    );
  }
  const bank = [word(1, "bank", "берег"), word(2, "bank", "банк")];
  const reversed = makeIndex(bank);
  assert.ok(
    grade(
      reversed,
      reversed.items.get(1),
      { ...question, direction: "ru" },
      "банк",
    ).alternative,
  );
});

test("only a scheduled first recognition adds a writing round, even for one selected word", () => {
  const index = makeIndex([quick, slow]);
  const source = practicePool(index, [quick]).queue;
  const [q] = buildDeck(index, source, { ...settings, format: "choice" }, true);
  const correct = { correct: true, alternative: false, assisted: false };
  assert.ok(outcome(q, true, false, correct).repeat);
  assert.ok(!outcome(q, false, false, correct).repeat);
  assert.ok(!outcome(q, false, false, { ...correct, assisted: true }).repeat);
  assert.ok(
    !outcome({ ...q, firstChoice: false }, true, false, correct).repeat,
  );
  assert.deepEqual(outcome(q, true, false, { ...correct, assisted: true }), {
    bucket: "helped",
    repeat: true,
  });
  assert.deepEqual(outcome(q, true, false, { ...correct, correct: false }), {
    bucket: "wrong",
    repeat: true,
  });
  assert.deepEqual(outcome(q, false, true, correct), {
    bucket: "fixed",
    repeat: false,
  });
  assert.deepEqual(outcome(q, false, true, { ...correct, alternative: true }), {
    bucket: undefined,
    repeat: false,
  });
});
