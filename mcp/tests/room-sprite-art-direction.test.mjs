import test from 'node:test';
import assert from 'node:assert/strict';
import { roomSpriteArtDirection } from '../room-sprite-art-direction.mjs';

const EXPECTED_FILENAMES = [
  'normal.png',
  'smile.png',
  'sad.png',
  'tap.png',
  'move-0.png',
  'move-1.png',
  'move-2.png',
  'move-3.png',
];

const EXPECTED_MAPPINGS = [
  { kind: 'walk', body_type: 'humanoid', subtype: 'chibi' },
  { kind: 'hop', body_type: 'nonhuman', subtype: 'rabbit' },
  { kind: 'glide', body_type: 'nonhuman', subtype: 'ray' },
];

test('maps walk, hop, and glide to exact body_type, subtype, and JSON shape', () => {
  for (const expected of EXPECTED_MAPPINGS) {
    const result = roomSpriteArtDirection(expected.kind);

    assert.deepEqual(Object.keys(result), [
      'kind',
      'body_type',
      'subtype',
      'slots',
      'prompt_ja',
    ]);
    assert.equal(result.kind, expected.kind);
    assert.equal(result.body_type, expected.body_type);
    assert.equal(result.subtype, expected.subtype);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  }
});

test('returns fixed ordered slots with distinct descriptions and explicit sad cues', () => {
  for (const { kind } of EXPECTED_MAPPINGS) {
    const first = roomSpriteArtDirection(kind);
    const second = roomSpriteArtDirection(kind);

    assert.deepEqual(
      first.slots.map((slot) => slot.filename),
      EXPECTED_FILENAMES,
    );

    for (const slot of first.slots) {
      assert.deepEqual(Object.keys(slot), ['filename', 'description']);
      assert.equal(typeof slot.description, 'string');
      assert.ok(slot.description.trim().length > 0);
    }

    const uniqueDescriptions = new Set(first.slots.map((slot) => slot.description));
    assert.equal(uniqueDescriptions.size, EXPECTED_FILENAMES.length);

    const sadSlot = first.slots.find((slot) => slot.filename === 'sad.png');
    assert.match(sadSlot.description, /涙目/);
    assert.match(sadSlot.description, /下がり眉/);
    assert.match(sadSlot.description, /下がった口角/);

    assert.match(first.prompt_ja, /アイデンティティ/);
    assert.match(first.prompt_ja, /完全透過/);
    assert.match(first.prompt_ja, /96x96/);
    assert.match(first.prompt_ja, /RGBA/);
    assert.match(first.prompt_ja, /y=80/);
    assert.match(first.prompt_ja, /涙目/);
    assert.match(first.prompt_ja, /下がり眉/);
    assert.match(first.prompt_ja, /下がった口角/);
    assert.match(first.prompt_ja, /オーナー提供リファレンス/);
    assert.match(first.prompt_ja, /目視レビュー/);
    assert.match(first.prompt_ja, /ステージング/);
    assert.match(first.prompt_ja, /source=authored/);
    assert.match(first.prompt_ja, /行っていません/);

    first.slots[0].description = 'mutated';
    assert.notEqual(second.slots[0].description, 'mutated');
  }
});

test('encodes distinct ordered movement directions for walk, hop, and glide', () => {
  const walk = roomSpriteArtDirection('walk');
  const hop = roomSpriteArtDirection('hop');
  const glide = roomSpriteArtDirection('glide');

  const moveText = (result) =>
    result.slots
      .filter((slot) => slot.filename.startsWith('move-'))
      .map((slot) => slot.description);

  const walkMoves = moveText(walk);
  const hopMoves = moveText(hop);
  const glideMoves = moveText(glide);

  assert.notDeepEqual(walkMoves, hopMoves);
  assert.notDeepEqual(walkMoves, glideMoves);
  assert.notDeepEqual(hopMoves, glideMoves);

  assert.match(walkMoves[0], /左足支持/);
  assert.match(walkMoves[2], /右足支持/);
  assert.match(walk.prompt_ja, /交互/);

  assert.match(hopMoves[0], /プリロード/);
  assert.match(hopMoves[1], /y=80 より明確に浮いた/);
  assert.match(hopMoves[3], /着地/);
  assert.match(hop.prompt_ja, /実際のジャンプ滞空フレーム/);

  for (const frame of glideMoves) {
    assert.match(frame, /ヒレ/);
    assert.match(frame, /歩行なし/);
  }
  assert.match(glide.prompt_ja, /歩行動作を一切描かず/);
});

test('throws for invalid kinds', () => {
  const invalidKinds = [
    '',
    'run',
    'WALK',
    'walk ',
    ' walk',
    'toString',
    '__proto__',
    null,
    undefined,
    123,
    {},
    ['walk'],
    Object.create(null),
  ];

  for (const invalid of invalidKinds) {
    assert.throws(() => roomSpriteArtDirection(invalid), Error);
  }
});
