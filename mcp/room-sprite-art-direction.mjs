const KIND_SPECS = Object.freeze({
  walk: Object.freeze({
    body_type: 'humanoid',
    subtype: 'chibi',
    subjectJa: 'デフォルメ頭身のヒューマノイド（chibi）キャラクター',
    baselineNoteJa:
      '全8枚で足元の基準ラインを y=80 に統一する（実際のジャンプ動作はないため全フレーム y=80 基準）。',
    movementSummaryJa:
      '左右の支持脚と腕振りを交互に切り替える4枚の独立した歩行サイクル（move-0〜move-3）として描く。',
    slots: Object.freeze([
      Object.freeze({
        filename: 'normal.png',
        description:
          '落ち着いたリラックス待機ポーズ。自然な通常表情で力を抜いて立ち、足元を基準線 y=80 に合わせた96x96の単体RGBA静止画。',
      }),
      Object.freeze({
        filename: 'smile.png',
        description:
          '明るい笑顔の静止ポーズ。目元と口元がはっきりほころぶ喜びの表情で、normal.pngと明確に区別でき、同スケール・足元 y=80 固定。',
      }),
      Object.freeze({
        filename: 'sad.png',
        description:
          '涙目の明確に悲しい表情。うるんだ瞳に涙を浮かべ、はっきり下がり眉と下がった口角（への字口）で落ち込む待機姿勢。足元 y=80 固定。',
      }),
      Object.freeze({
        filename: 'tap.png',
        description:
          'タップされた瞬間のリアクションポーズ。軽く驚いて弾むような反応表情と控えめな身振りで、normal/smile/sadと明確に差別化。足元 y=80 固定。',
      }),
      Object.freeze({
        filename: 'move-0.png',
        description:
          '歩行サイクル1/4（左足支持・踏み出しA）。右足を前に出して足元 y=80 に接地し、左足で後方から押し出しつつ逆側の腕を振る独立ポーズ。',
      }),
      Object.freeze({
        filename: 'move-1.png',
        description:
          '歩行サイクル2/4（左足支持・通過A）。左足の支持脚に重心を乗せて足元 y=80 を保ち、反対の脚が中央を通過する中間ポーズ。',
      }),
      Object.freeze({
        filename: 'move-2.png',
        description:
          '歩行サイクル3/4（右足支持・踏み出しB）。move-0と左右の支持を完全に入れ替え、左足を前に出して y=80 に接地し反対の腕を振る独立ポーズ。',
      }),
      Object.freeze({
        filename: 'move-3.png',
        description:
          '歩行サイクル4/4（右足支持・通過B）。右足の支持脚に重心を乗せて足元 y=80 を保ち、もう片方の脚が中央を通過してmove-0へ繋がるポーズ。',
      }),
    ]),
  }),
  hop: Object.freeze({
    body_type: 'nonhuman',
    subtype: 'rabbit',
    subjectJa: '非人間・ウサギ型（rabbit）クリーチャー',
    baselineNoteJa:
      '待機・表情・溜め・着地フレームは足元基準ラインを y=80 に統一し、実際のジャンプ滞空フレーム（move-1・move-2）のみ y=80 より上へ浮く例外とする。',
    movementSummaryJa:
      '溜め（プリロード）→跳躍上昇→空中ピーク／着地準備→着地の4枚の独立したホップサイクル（move-0〜move-3）として描く。',
    slots: Object.freeze([
      Object.freeze({
        filename: 'normal.png',
        description:
          '落ち着いたリラックス待機ポーズ。耳と姿勢を自然に保った穏やかな通常表情で、接地を基準線 y=80 に合わせた96x96の単体RGBA静止画。',
      }),
      Object.freeze({
        filename: 'smile.png',
        description:
          '明るい笑顔の静止ポーズ。目を細めて口元が弾むご機嫌な表情で、normal.pngと明確に区別でき、同スケール・足元 y=80 固定。',
      }),
      Object.freeze({
        filename: 'sad.png',
        description:
          '涙目の明確に悲しい表情。うるんだ瞳に涙を浮かべ、はっきり下がり眉と下がった口角（への字口）、やや垂れた耳で落ち込む姿勢。足元 y=80 固定。',
      }),
      Object.freeze({
        filename: 'tap.png',
        description:
          'タップされた瞬間のリアクションポーズ。びくっと耳と体が反応する驚き・気付きの表情で、normal/smile/sadと明確に差別化。足元 y=80 固定。',
      }),
      Object.freeze({
        filename: 'move-0.png',
        description:
          'ホップサイクル1/4（溜め・プリロード）。跳躍直前に後脚を折り畳んで体を低く沈め、足元を y=80 にしっかり接地させた独立ポーズ。',
      }),
      Object.freeze({
        filename: 'move-1.png',
        description:
          'ホップサイクル2/4（跳躍・上昇）。後脚で蹴り出して体全体を伸ばし、実際のジャンプとして足元が基準線 y=80 より明確に浮いた空中ポーズ。',
      }),
      Object.freeze({
        filename: 'move-2.png',
        description:
          'ホップサイクル3/4（最高点・着地準備）。y=80 より上の滞空状態を保ちつつ前脚を着地方向へ伸ばし、耳が後ろになびく独立ポーズ。',
      }),
      Object.freeze({
        filename: 'move-3.png',
        description:
          'ホップサイクル4/4（着地・衝撃吸収）。四肢が基準線 y=80 に戻って着地し、体をわずかに沈めて衝撃を受け止める独立ポーズ。',
      }),
    ]),
  }),
  glide: Object.freeze({
    body_type: 'nonhuman',
    subtype: 'ray',
    subjectJa: '非人間・エイ型（ray）クリーチャー',
    baselineNoteJa:
      '歩行やジャンプは行わないため、全8枚で胴体下端の基準ラインを y=80 に統一する（実際のジャンプ時以外の基準線固定ルールに厳密準拠）。',
    movementSummaryJa:
      '脚や歩行動作を一切描かず、左右のヒレの波打ち位相（上げ始め→上端→打ち下ろし→滑空余韻）による4枚の独立した滑空サイクル（move-0〜move-3）として描く。',
    slots: Object.freeze([
      Object.freeze({
        filename: 'normal.png',
        description:
          '落ち着いたリラックス待機ポーズ。ヒレを穏やかに広げた自然な通常表情で、下端基準を y=80 に合わせた96x96の単体RGBA静止画。',
      }),
      Object.freeze({
        filename: 'smile.png',
        description:
          '明るい笑顔の静止ポーズ。楽しげな目元と口元がはっきり分かる喜びの表情で、normal.pngと明確に区別でき、同スケール・基準 y=80 固定。',
      }),
      Object.freeze({
        filename: 'sad.png',
        description:
          '涙目の明確に悲しい表情。うるんだ瞳に涙を浮かべ、はっきり下がり眉と下がった口角（への字口）でしゅんとした姿勢。基準 y=80 固定。',
      }),
      Object.freeze({
        filename: 'tap.png',
        description:
          'タップされた瞬間のリアクションポーズ。ヒレ先がぴくっと反応し驚き・気付きが伝わる表情で、normal/smile/sadと明確に差別化。基準 y=80 固定。',
      }),
      Object.freeze({
        filename: 'move-0.png',
        description:
          '滑空サイクル1/4（ヒレ上げ始め・歩行なし）。脚や足踏みは描かず、左右の胸ビレを中立位置から上向きへ持ち上げ始める独立ポーズ。基準 y=80 固定。',
      }),
      Object.freeze({
        filename: 'move-1.png',
        description:
          '滑空サイクル2/4（ヒレ上端・歩行なし）。歩行動作なしで左右のヒレ先が最も高く反り上がり、尾が滑らかに追従する波打ちピークの独立ポーズ。基準 y=80 固定。',
      }),
      Object.freeze({
        filename: 'move-2.png',
        description:
          '滑空サイクル3/4（ヒレ打ち下ろし・歩行なし）。脚を使わず左右のヒレを大きく下へ押し下げて推進する滑空ストロークの独立ポーズ。基準 y=80 固定。',
      }),
      Object.freeze({
        filename: 'move-3.png',
        description:
          '滑空サイクル4/4（ヒレ下端・滑空余韻・歩行なし）。打ち下ろし後のヒレ先が緩やかに水平へ戻り、move-0へ途切れなく繋がる独立ポーズ。基準 y=80 固定。',
      }),
    ]),
  }),
});

function buildPromptJa(kind, spec) {
  const slotLines = spec.slots.map(
    (slot, index) => `${index + 1}. ${slot.filename}: ${slot.description}`,
  );

  return [
    `Creature Lab ルーム用スプライト画像生成プロンプト（種別: ${kind} / body_type: ${spec.body_type} / subtype: ${spec.subtype}）`,
    `対象キャラクター: ${spec.subjectJa}`,
    '',
    '【固定ルール】',
    '- 同一キャラクターのアイデンティティ・頭身比率・体型・服装や模様・配色を全8枚で完全に固定すること。',
    '- 全8枚で全身のスケール感とシルエットの収まりを統一し、背景は完全透過（透明背景）にすること。',
    '- 文字・テキスト・ロゴ・記号・枠線・背景小物・地面の影（ドロップシャドウや接地影）は一切描かないこと。',
    '- スプライトシートにまとめず、96x96ピクセルの静止画RGBA PNGファイルとして8枚を個別に書き出すこと。',
    `- 基準ラインは実際のジャンプ時を除き y=80 に統一すること。${spec.baselineNoteJa}`,
    '- 表情4種は一目で区別できる差をつけること: normal.png（落ち着いたリラックス待機）、smile.png（明るい笑顔）、sad.png（涙目・うるんだ瞳・下がり眉・下がった口角／への字口の明確な悲しみ）、tap.png（タップ時の反応リアクション）。',
    `- 動き4種（move-0.png〜move-3.png）は4枚の独立ポーズとして順序どおりに構成すること。${spec.movementSummaryJa}`,
    '',
    '【出力ファイル一覧（固定順・各96x96 RGBA静止画）】',
    ...slotLines,
    '',
    '【重要・次の手順】',
    '- 本出力は画像生成AI向けの指示書のみであり、画像の生成・ファイル保存・パッケージ化は行っていません。',
    '- 参照画像を用いる場合は、権利者・オーナーから利用許諾を得たオーナー提供リファレンスのみを使用すること。',
    '- 生成した8枚の画像は、まず目視レビューして透過・影なし・96x96 RGBA・基準線 y=80・キャラクター統一性・表情差と動き順を確認すること。',
    '- レビュー承認後にローカルのステージング領域へ配置し、Creature Lab のパック化時は source=authored を指定して取り込むこと。',
  ].join('\n');
}

export function roomSpriteArtDirection(kind) {
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(KIND_SPECS, kind)) {
    const received = typeof kind === 'string' ? JSON.stringify(kind) : typeof kind;
    throw new Error(
      `Invalid room sprite kind (${received}). Expected exact "walk", "hop", or "glide".`,
    );
  }

  const spec = KIND_SPECS[kind];
  const slots = spec.slots.map(({ filename, description }) => ({
    filename,
    description,
  }));

  return {
    kind,
    body_type: spec.body_type,
    subtype: spec.subtype,
    slots,
    prompt_ja: buildPromptJa(kind, spec),
  };
}
