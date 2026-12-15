/**
 * ============================================================
 * qrCode.js ― 完全オフライン ISO/IEC 18004 準拠 QRコード生成モジュール
 * ============================================================
 * 外部ライブラリや外部API・CDN通信を一切使わず、純粋な JavaScript のみで
 * Byteモード（UTF-8）・誤り訂正レベル M（Version 1〜10 / 最大213バイト）の
 * QRコードマトリクスを生成し、SVG描画およびPNG画像ダウンロードを提供します。
 */

/**
 * ISO/IEC 18004 Table 9 準拠: 誤り訂正レベル M（Version 1〜10）のブロック構成表。
 * - maxBytes: Byteモード（8bit文字数ヘッダ: V1〜9, 16bit文字数ヘッダ: V10）の最大バイト数
 * - totalDataCodewords: データコードワード総数
 * - ecPerBlock: 1ブロックあたりの誤り訂正コードワード数
 * - groups: [ブロック数, 1ブロックあたりのデータコードワード数] の配列
 * - remainderBits: ビット列末尾の残余0ビット数（V2〜6は7bit、それ以外は0bit）
 */
const EC_M_TABLE = [
  null,
  { version: 1, maxBytes: 14, totalDataCodewords: 16, ecPerBlock: 10, groups: [[1, 16]], remainderBits: 0 },
  { version: 2, maxBytes: 26, totalDataCodewords: 28, ecPerBlock: 16, groups: [[1, 28]], remainderBits: 7 },
  { version: 3, maxBytes: 42, totalDataCodewords: 44, ecPerBlock: 26, groups: [[1, 44]], remainderBits: 7 },
  { version: 4, maxBytes: 62, totalDataCodewords: 64, ecPerBlock: 18, groups: [[2, 32]], remainderBits: 7 },
  { version: 5, maxBytes: 84, totalDataCodewords: 86, ecPerBlock: 24, groups: [[2, 43]], remainderBits: 7 },
  { version: 6, maxBytes: 106, totalDataCodewords: 108, ecPerBlock: 16, groups: [[4, 27]], remainderBits: 7 },
  { version: 7, maxBytes: 122, totalDataCodewords: 124, ecPerBlock: 18, groups: [[4, 31]], remainderBits: 0 },
  { version: 8, maxBytes: 152, totalDataCodewords: 154, ecPerBlock: 22, groups: [[2, 38], [2, 39]], remainderBits: 0 },
  { version: 9, maxBytes: 180, totalDataCodewords: 182, ecPerBlock: 22, groups: [[3, 36], [2, 37]], remainderBits: 0 },
  { version: 10, maxBytes: 213, totalDataCodewords: 216, ecPerBlock: 26, groups: [[4, 43], [1, 44]], remainderBits: 0 }
];

/** Version 1〜10 のアライメントパターン中心座標表（ISO/IEC 18004 Annex E） */
const ALIGNMENT_POSITIONS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50]
];

/** GF(256) 演算用テーブル（原始多項式 0x11D: x^8 + x^4 + x^3 + x^2 + 1） */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

/**
 * 指定された誤り訂正コードワード数に対応する Reed-Solomon 生成多項式を作成します。
 *
 * @param {number} ecCount
 * @returns {Uint8Array}
 */
function createRsGenerator(ecCount) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

/**
 * データブロックに対する Reed-Solomon 誤り訂正コードワードを計算します。
 *
 * @param {Uint8Array} dataBlock
 * @param {number} ecCount
 * @returns {Uint8Array}
 */
function computeRsRemainder(dataBlock, ecCount) {
  const gen = createRsGenerator(ecCount);
  const buffer = new Uint8Array(dataBlock.length + ecCount);
  buffer.set(dataBlock, 0);

  for (let i = 0; i < dataBlock.length; i += 1) {
    const coef = buffer[i];
    if (coef === 0) continue;
    for (let j = 1; j <= ecCount; j += 1) {
      buffer[i + j] ^= gfMul(gen[j], coef);
    }
  }

  return buffer.slice(dataBlock.length);
}

/**
 * UTF-8 バイト列から適合する最小の QR バージョン（1〜10）を選定し、
 * データ＋誤り訂正＋残余ビットを含む最終ビット列を構築します。
 *
 * @param {Uint8Array} bytes
 * @returns {{ spec: object, bits: number[] }}
 */
function buildFinalBitStream(bytes) {
  let spec = null;
  for (let v = 1; v <= 10; v += 1) {
    if (bytes.length <= EC_M_TABLE[v].maxBytes) {
      spec = EC_M_TABLE[v];
      break;
    }
  }
  if (!spec) {
    throw new Error(`QRコードの上限（213バイト）を超えています（現在 ${bytes.length} バイト）`);
  }

  const bits = [];
  const pushBits = (value, width) => {
    for (let i = width - 1; i >= 0; i -= 1) {
      bits.push((value >> i) & 1);
    }
  };

  // Byteモード (0100) + 文字数インジケータ（V1〜9は8bit、V10は16bit）
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);

  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }

  const capacityBits = spec.totalDataCodewords * 8;
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) {
    bits.push(0);
  }

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  // 残余領域を 0xEC / 0x11 パディングコードワードで交互に埋める
  let padToggle = 0;
  while (bits.length < capacityBits) {
    pushBits(padToggle % 2 === 0 ? 0xec : 0x11, 8);
    padToggle += 1;
  }

  // ビット列を8bitごとのデータコードワードへ変換
  const dataCodewords = new Uint8Array(spec.totalDataCodewords);
  for (let i = 0; i < spec.totalDataCodewords; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) {
      val = (val << 1) | bits[i * 8 + b];
    }
    dataCodewords[i] = val;
  }

  // ブロック分割と RS 誤り訂正コードワード生成
  const blocks = [];
  let offset = 0;
  let maxBlockDataLen = 0;

  for (const [blockCount, blockDataLen] of spec.groups) {
    if (blockDataLen > maxBlockDataLen) {
      maxBlockDataLen = blockDataLen;
    }
    for (let i = 0; i < blockCount; i += 1) {
      const slice = dataCodewords.slice(offset, offset + blockDataLen);
      offset += blockDataLen;
      blocks.push({
        data: slice,
        ec: computeRsRemainder(slice, spec.ecPerBlock)
      });
    }
  }

  // データコードワードと誤り訂正コードワードをそれぞれインターリーブ
  const finalBits = [];
  const pushByte = (byteVal) => {
    for (let b = 7; b >= 0; b -= 1) {
      finalBits.push((byteVal >> b) & 1);
    }
  };

  for (let i = 0; i < maxBlockDataLen; i += 1) {
    for (const block of blocks) {
      if (i < block.data.length) {
        pushByte(block.data[i]);
      }
    }
  }

  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of blocks) {
      pushByte(block.ec[i]);
    }
  }

  for (let i = 0; i < spec.remainderBits; i += 1) {
    finalBits.push(0);
  }

  return { spec, bits: finalBits };
}

/**
 * 2次元配列を作成します。
 */
function createGrid(size, fill = 0) {
  return Array.from({ length: size }, () => new Uint8Array(size).fill(fill));
}

function setReservedModule(modules, reserved, r, c, dark) {
  modules[r][c] = dark ? 1 : 0;
  reserved[r][c] = 1;
}

/**
 * ファインダパターン（7×7）と周囲のセパレータ（1セル幅の白枠）を配置します。
 */
function placeFinderPattern(modules, reserved, topRow, leftCol) {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = topRow + dr;
      const c = leftCol + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;

      const isSeparator = dr === -1 || dr === 7 || dc === -1 || dc === 7;
      if (isSeparator) {
        setReservedModule(modules, reserved, r, c, false);
        continue;
      }

      const isOuterBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const isInnerCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      setReservedModule(modules, reserved, r, c, isOuterBorder || isInnerCenter);
    }
  }
}

/**
 * アライメントパターン（5×5）を配置します。
 */
function placeAlignmentPattern(modules, reserved, centerRow, centerCol) {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const isDark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      setReservedModule(modules, reserved, centerRow + dr, centerCol + dc, isDark);
    }
  }
}

/**
 * バージョン情報（18bit BCH(18,6): V7〜V10のみ）を配置します。
 */
function placeVersionInfo(modules, reserved, version) {
  if (version < 7) return;
  const size = modules.length;

  let d = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((d >> i) & 1) {
      d ^= (0x1f25 << (i - 12));
    }
  }
  const versionBits = (version << 12) | d;

  for (let i = 0; i < 18; i += 1) {
    const bit = ((versionBits >> i) & 1) === 1;
    const offset = i % 3;
    const band = Math.floor(i / 3);
    // 左下ブロック
    setReservedModule(modules, reserved, size - 11 + offset, band, bit);
    // 右上ブロック
    setReservedModule(modules, reserved, band, size - 11 + offset, bit);
  }
}

/**
 * フォーマット情報（15bit BCH(15,5) ^ 0x5412, ECレベル M='00'）を2か所に配置します。
 */
function placeFormatInfo(modules, reserved, maskPattern) {
  const size = modules.length;
  const formatData = maskPattern & 0b111; // EC level M = 0b00

  let d = formatData << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((d >> i) & 1) {
      d ^= (0x537 << (i - 10));
    }
  }
  const formatBits = ((formatData << 10) | d) ^ 0x5412;

  const copy1Coords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  const copy2Coords = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
    [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
    [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
  ];

  for (let i = 0; i < 15; i += 1) {
    // bit 14（MSB）から bit 0（LSB）の順に配置
    const bit = ((formatBits >> (14 - i)) & 1) === 1;
    const [r1, c1] = copy1Coords[i];
    const [r2, c2] = copy2Coords[i];
    setReservedModule(modules, reserved, r1, c1, bit);
    setReservedModule(modules, reserved, r2, c2, bit);
  }
}

/**
 * 機能パターン（ファインダ・アライメント・タイミング・ダークモジュール・バージョン情報）を初期化します。
 */
function buildBaseMatrix(version) {
  const size = version * 4 + 17;
  const modules = createGrid(size, 0);
  const reserved = createGrid(size, 0);

  // 3隅のファインダパターン＋セパレータ
  placeFinderPattern(modules, reserved, 0, 0);
  placeFinderPattern(modules, reserved, 0, size - 7);
  placeFinderPattern(modules, reserved, size - 7, 0);

  // アライメントパターン（V2〜V10）
  const centers = ALIGNMENT_POSITIONS[version];
  for (const r of centers) {
    for (const c of centers) {
      const overlapsTopLeft = r <= 8 && c <= 8;
      const overlapsTopRight = r <= 8 && c >= size - 9;
      const overlapsBottomLeft = r >= size - 9 && c <= 8;
      if (!overlapsTopLeft && !overlapsTopRight && !overlapsBottomLeft) {
        placeAlignmentPattern(modules, reserved, r, c);
      }
    }
  }

  // タイミングパターン（row 6, col 6）
  for (let i = 8; i < size - 8; i += 1) {
    const isDark = i % 2 === 0;
    if (!reserved[6][i]) {
      setReservedModule(modules, reserved, 6, i, isDark);
    }
    if (!reserved[i][6]) {
      setReservedModule(modules, reserved, i, 6, isDark);
    }
  }

  // ダークモジュール (4*v + 9, 8)
  setReservedModule(modules, reserved, 4 * version + 9, 8, true);

  // バージョン情報（V7〜V10）
  placeVersionInfo(modules, reserved, version);

  // フォーマット情報位置を予約済みとしてマーク（後でマスクごとに上書き）
  placeFormatInfo(modules, reserved, 0);

  return { size, modules, reserved };
}

/**
 * データビット列を右下からジグザグ順で未予約セルへ配置します。
 */
function placeDataBits(modules, reserved, bits) {
  const size = modules.length;
  let bitIdx = 0;
  let upward = true;

  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) {
      col -= 1; // 縦タイミング列をスキップ
    }
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (!reserved[row][c]) {
          modules[row][c] = bitIdx < bits.length ? bits[bitIdx] : 0;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }
}

/** ISO/IEC 18004 標準マスク条件（0〜7） */
function isMaskBitFlipped(maskPattern, r, c) {
  switch (maskPattern) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

/**
 * ISO/IEC 18004 評価ルール 1〜4 に基づきマスクのペナルティスコアを計算します。
 */
function evaluatePenalty(modules) {
  const size = modules.length;
  let penalty = 0;

  // ルール1: 同じ色が5つ以上連続する行・列
  for (let r = 0; r < size; r += 1) {
    let rowRun = 1;
    let colRun = 1;
    for (let i = 1; i < size; i += 1) {
      if (modules[r][i] === modules[r][i - 1]) {
        rowRun += 1;
      } else {
        if (rowRun >= 5) penalty += 3 + (rowRun - 5);
        rowRun = 1;
      }
      if (modules[i][r] === modules[i - 1][r]) {
        colRun += 1;
      } else {
        if (colRun >= 5) penalty += 3 + (colRun - 5);
        colRun = 1;
      }
    }
    if (rowRun >= 5) penalty += 3 + (rowRun - 5);
    if (colRun >= 5) penalty += 3 + (colRun - 5);
  }

  // ルール2: 2×2 の同色ブロック
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const val = modules[r][c];
      if (val === modules[r][c + 1] && val === modules[r + 1][c] && val === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // ルール3: 1:1:3:1:1 パターン + 前後4セル白（ファインダ類似パターン）
  const matchesFinderLike = (line, start) => {
    const a = (
      line[start] === 1 && line[start + 1] === 0 && line[start + 2] === 1
      && line[start + 3] === 1 && line[start + 4] === 1 && line[start + 5] === 0
      && line[start + 6] === 1 && line[start + 7] === 0 && line[start + 8] === 0
      && line[start + 9] === 0 && line[start + 10] === 0
    );
    const b = (
      line[start] === 0 && line[start + 1] === 0 && line[start + 2] === 0
      && line[start + 3] === 0 && line[start + 4] === 1 && line[start + 5] === 0
      && line[start + 6] === 1 && line[start + 7] === 1 && line[start + 8] === 1
      && line[start + 9] === 0 && line[start + 10] === 1
    );
    return (a ? 1 : 0) + (b ? 1 : 0);
  };

  const colBuf = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    for (let r = 0; r < size; r += 1) {
      colBuf[r] = modules[r][i];
    }
    for (let start = 0; start <= size - 11; start += 1) {
      penalty += matchesFinderLike(modules[i], start) * 40;
      penalty += matchesFinderLike(colBuf, start) * 40;
    }
  }

  // ルール4: 全体の黒セル比率と50%との乖離
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c] === 1) darkCount += 1;
    }
  }
  const percent = (darkCount * 100) / (size * size);
  const prev5 = Math.floor(percent / 5) * 5;
  const next5 = prev5 + 5;
  const k = Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5);
  penalty += Math.floor(k) * 10;

  return penalty;
}

/**
 * テキストから ISO/IEC 18004 準拠の QRコードマトリクス（ECレベル M・Version 1〜10）を生成します。
 *
 * @param {string} text
 * @returns {{ version: number, size: number, modules: number[][] }}
 */
export function generateQrMatrix(text) {
  const inputStr = String(text ?? '');
  const bytes = new TextEncoder().encode(inputStr);
  const { spec, bits } = buildFinalBitStream(bytes);
  const { size, modules: baseModules, reserved } = buildBaseMatrix(spec.version);

  placeDataBits(baseModules, reserved, bits);

  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestModules = null;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = baseModules.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (!reserved[r][c] && isMaskBitFlipped(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    placeFormatInfo(candidate, reserved, mask);

    const score = evaluatePenalty(candidate);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  // テスト・呼び出し側で扱いやすいよう boolean/0-1 の通常配列へ整形
  const normalizedModules = bestModules.map((row) => Array.from(row));
  return {
    version: spec.version,
    size,
    mask: bestMask,
    modules: normalizedModules
  };
}

/**
 * 指定した SVG 要素に QRコードを描画します（innerHTML 不使用・クワイエットゾーン白背景付き）。
 *
 * @param {SVGElement} svgEl
 * @param {string} text
 * @param {{ quietZone?: number }} [options]
 * @returns {{ version: number, size: number }}
 */
export function renderQrSvg(svgEl, text, options = {}) {
  if (!svgEl) {
    throw new Error('QR描画先のSVG要素が見つかりません');
  }

  const quietZone = Number.isFinite(options.quietZone)
    ? Math.max(0, Math.round(options.quietZone))
    : 4;
  const { version, size, modules } = generateQrMatrix(text);
  const total = size + quietZone * 2;
  const svgNs = 'http://www.w3.org/2000/svg';

  while (svgEl.firstChild) {
    svgEl.removeChild(svgEl.firstChild);
  }

  svgEl.setAttribute('viewBox', `0 0 ${total} ${total}`);
  svgEl.setAttribute('shape-rendering', 'crispEdges');

  const bgRect = document.createElementNS(svgNs, 'rect');
  bgRect.setAttribute('x', '0');
  bgRect.setAttribute('y', '0');
  bgRect.setAttribute('width', String(total));
  bgRect.setAttribute('height', String(total));
  bgRect.setAttribute('fill', '#FFFFFF');
  svgEl.appendChild(bgRect);

  // 横方向の連続黒セルをまとめて1本の <path> にし、隙間やぼやけを防ぐ
  const pathParts = [];
  for (let r = 0; r < size; r += 1) {
    let c = 0;
    while (c < size) {
      if (modules[r][c] === 1) {
        const startC = c;
        while (c < size && modules[r][c] === 1) {
          c += 1;
        }
        const runLen = c - startC;
        pathParts.push(`M${startC + quietZone} ${r + quietZone}h${runLen}v1h-${runLen}z`);
      } else {
        c += 1;
      }
    }
  }

  const pathEl = document.createElementNS(svgNs, 'path');
  pathEl.setAttribute('d', pathParts.join(''));
  pathEl.setAttribute('fill', '#000000');
  svgEl.appendChild(pathEl);

  return { version, size };
}

/**
 * オフスクリーン Canvas でくっきりした PNG 画像を生成してダウンロードします。
 *
 * @param {string} text
 * @param {string} [filename]
 * @param {{ pixelSize?: number, quietZone?: number }} [options]
 */
export function downloadQrPng(text, filename = 'campus-wallet-qr.png', options = {}) {
  const pixelSize = Number.isFinite(options.pixelSize)
    ? Math.max(1, Math.round(options.pixelSize))
    : 10;
  const quietZone = Number.isFinite(options.quietZone)
    ? Math.max(0, Math.round(options.quietZone))
    : 4;

  const { size, modules } = generateQrMatrix(text);
  const totalPx = (size + quietZone * 2) * pixelSize;

  const canvas = document.createElement('canvas');
  canvas.width = totalPx;
  canvas.height = totalPx;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D コンテキストを取得できませんでした');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, totalPx, totalPx);

  ctx.fillStyle = '#000000';
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c] === 1) {
        ctx.fillRect(
          (c + quietZone) * pixelSize,
          (r + quietZone) * pixelSize,
          pixelSize,
          pixelSize
        );
      }
    }
  }

  const triggerDownload = (href, shouldRevoke = false) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename || 'campus-wallet-qr.png';
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (shouldRevoke) {
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    }
  };

  if (typeof canvas.toBlob === 'function') {
    canvas.toBlob((blob) => {
      if (blob) {
        triggerDownload(URL.createObjectURL(blob), true);
      } else {
        triggerDownload(canvas.toDataURL('image/png'));
      }
    }, 'image/png');
  } else {
    triggerDownload(canvas.toDataURL('image/png'));
  }
}
