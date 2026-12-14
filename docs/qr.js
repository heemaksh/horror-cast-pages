(() => {
  // ISO/IEC 18004 QR Code Generator (Byte mode, Error Correction Level M, Versions 1-10)
  // Self-contained with zero external dependencies; renders both SVG and Canvas.

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      const next = new Uint8Array(poly.length + 1);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEc(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      res.copyWithin(0, 1);
      res[ecCount - 1] = 0;
      for (let j = 0; j < ecCount; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  // Version tables for EC Level M:
  // [version, dataCodewords, ecPerBlock, [[blockCount, dataInBlock], ...], alignmentCoords]
  const VERSIONS_M = [
    null,
    [1, 16, 10, [[1, 16]], []],
    [2, 28, 16, [[1, 28]], [6, 18]],
    [3, 44, 26, [[1, 44]], [6, 22]],
    [4, 64, 18, [[2, 32]], [6, 26]],
    [5, 86, 24, [[2, 43]], [6, 30]],
    [6, 108, 16, [[4, 27]], [6, 34]],
    [7, 124, 18, [[4, 31]], [6, 22, 38]],
    [8, 154, 22, [[2, 38], [2, 39]], [6, 24, 42]],
    [9, 182, 22, [[3, 36], [2, 37]], [6, 26, 46]],
    [10, 216, 26, [[4, 43], [1, 44]], [6, 28, 50]]
  ];

  function encodeDataBits(bytes, version, dataCapacity) {
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    };

    // Byte mode: 0100
    pushBits(0b0100, 4);
    const countBits = version <= 9 ? 8 : 16;
    pushBits(bytes.length, countBits);

    for (let i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }

    const maxBits = dataCapacity * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    pushBits(0, termLen);

    while (bits.length % 8 !== 0) bits.push(0);

    const pads = [0xec, 0x11];
    let padIdx = 0;
    while (bits.length < maxBits) {
      pushBits(pads[padIdx & 1], 8);
      padIdx++;
    }

    const codewords = new Uint8Array(dataCapacity);
    for (let i = 0; i < dataCapacity; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) {
        b = (b << 1) | bits[i * 8 + j];
      }
      codewords[i] = b;
    }
    return codewords;
  }

  function interleaveBlocks(codewords, ecPerBlock, blockSpecs) {
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const [count, dataLen] of blockSpecs) {
      for (let i = 0; i < count; i++) {
        const slice = codewords.slice(offset, offset + dataLen);
        offset += dataLen;
        dataBlocks.push(slice);
        ecBlocks.push(rsComputeEc(slice, ecPerBlock));
      }
    }

    const out = [];
    const maxDataLen = Math.max(...dataBlocks.map(b => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) {
        if (i < blk.length) out.push(blk[i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const blk of ecBlocks) {
        out.push(blk[i]);
      }
    }
    return out;
  }

  function bchFormatInfo(ecFormatBits, mask) {
    const data = (ecFormatBits << 3) | mask;
    let d = data << 10;
    const gen = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((d >>> i) & 1) d ^= gen << (i - 10);
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function bchVersionInfo(version) {
    let d = version << 12;
    const gen = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((d >>> i) & 1) d ^= gen << (i - 12);
    }
    return (version << 12) | d;
  }

  function createMatrix(size) {
    return Array.from({ length: size }, () => new Uint8Array(size));
  }

  function placeFinder(modules, isFunc, row, col) {
    const size = modules.length;
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const y = row + dy;
        const x = col + dx;
        if (y < 0 || y >= size || x < 0 || x >= size) continue;
        const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const onBorder = dy === 0 || dy === 6 || dx === 0 || dx === 6;
        const inCore = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
        modules[y][x] = inOuter && (onBorder || inCore) ? 1 : 0;
        isFunc[y][x] = 1;
      }
    }
  }

  function placeAlignment(modules, isFunc, cy, cx) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const dark = Math.max(Math.abs(dy), Math.abs(dx)) !== 1;
        modules[cy + dy][cx + dx] = dark ? 1 : 0;
        isFunc[cy + dy][cx + dx] = 1;
      }
    }
  }

  function placeFormat(modules, isFunc, mask) {
    const size = modules.length;
    // EC Level M = 0b00
    const bits = bchFormatInfo(0b00, mask);
    for (let i = 0; i <= 5; i++) {
      const bit = (bits >>> i) & 1;
      modules[8][i] = bit;
      isFunc[8][i] = 1;
    }
    modules[8][7] = (bits >>> 6) & 1; isFunc[8][7] = 1;
    modules[8][8] = (bits >>> 7) & 1; isFunc[8][8] = 1;
    modules[7][8] = (bits >>> 8) & 1; isFunc[7][8] = 1;
    for (let i = 9; i < 15; i++) {
      modules[14 - i][8] = (bits >>> i) & 1;
      isFunc[14 - i][8] = 1;
    }

    for (let i = 0; i < 7; i++) {
      modules[size - 1 - i][8] = (bits >>> i) & 1;
      isFunc[size - 1 - i][8] = 1;
    }
    for (let i = 7; i < 15; i++) {
      modules[8][size - 15 + i] = (bits >>> i) & 1;
      isFunc[8][size - 15 + i] = 1;
    }
    modules[size - 8][8] = 1;
    isFunc[size - 8][8] = 1;
  }

  function placeVersion(modules, isFunc, version) {
    if (version < 7) return;
    const size = modules.length;
    const bits = bchVersionInfo(version);
    for (let i = 0; i < 18; i++) {
      const bit = (bits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = i % 3 + size - 11;
      modules[a][b] = bit; isFunc[a][b] = 1;
      modules[b][a] = bit; isFunc[b][a] = 1;
    }
  }

  function applyMask(modules, isFunc, mask) {
    const size = modules.length;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (isFunc[r][c]) continue;
        let invert = false;
        switch (mask) {
          case 0: invert = (r + c) % 2 === 0; break;
          case 1: invert = r % 2 === 0; break;
          case 2: invert = c % 3 === 0; break;
          case 3: invert = (r + c) % 3 === 0; break;
          case 4: invert = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
          case 5: invert = ((r * c) % 2) + ((r * c) % 3) === 0; break;
          case 6: invert = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0; break;
          case 7: invert = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0; break;
        }
        if (invert) modules[r][c] ^= 1;
      }
    }
  }

  function penaltyScore(modules) {
    const size = modules.length;
    let score = 0;

    // Rule 1: 5+ adjacent same-color modules
    for (let r = 0; r < size; r++) {
      let runColor = modules[r][0], runLen = 1;
      for (let c = 1; c < size; c++) {
        if (modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = modules[r][c];
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runColor = modules[0][c], runLen = 1;
      for (let r = 1; r < size; r++) {
        if (modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = modules[r][c];
          runLen = 1;
        }
      }
    }

    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
          score += 3;
        }
      }
    }

    // Rule 4: dark ratio balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r][c]) dark++;
      }
    }
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encode(text) {
    const bytes = new TextEncoder().encode(String(text || ""));
    let spec = null;
    for (let v = 1; v < VERSIONS_M.length; v++) {
      const cap = VERSIONS_M[v][1];
      const headerBytes = v <= 9 ? 2 : 3;
      if (bytes.length + headerBytes <= cap) {
        spec = VERSIONS_M[v];
        break;
      }
    }
    if (!spec) {
      throw new Error("QR payload too long for Version 10-M.");
    }

    const [version, dataCap, ecPerBlock, blockSpecs, alignCoords] = spec;
    const size = version * 4 + 17;
    const codewords = encodeDataBits(bytes, version, dataCap);
    const allBytes = interleaveBlocks(codewords, ecPerBlock, blockSpecs);

    const modules = createMatrix(size);
    const isFunc = createMatrix(size);

    placeFinder(modules, isFunc, 0, 0);
    placeFinder(modules, isFunc, 0, size - 7);
    placeFinder(modules, isFunc, size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      const dark = i % 2 === 0 ? 1 : 0;
      modules[6][i] = dark; isFunc[6][i] = 1;
      modules[i][6] = dark; isFunc[i][6] = 1;
    }

    for (const cy of alignCoords) {
      for (const cx of alignCoords) {
        if (isFunc[cy][cx]) continue;
        placeAlignment(modules, isFunc, cy, cx);
      }
    }

    placeFormat(modules, isFunc, 0);
    placeVersion(modules, isFunc, version);

    // Place data bits in zig-zag columns
    let bitIdx = 0;
    const totalBits = allBytes.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!isFunc[r][c] && bitIdx < totalBits) {
            const byte = allBytes[bitIdx >>> 3];
            modules[r][c] = (byte >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
        }
      }
    }

    let bestMask = 0;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      applyMask(modules, isFunc, m);
      placeFormat(modules, isFunc, m);
      const s = penaltyScore(modules);
      if (s < bestScore) {
        bestScore = s;
        bestMask = m;
      }
      applyMask(modules, isFunc, m);
    }

    applyMask(modules, isFunc, bestMask);
    placeFormat(modules, isFunc, bestMask);
    return modules;
  }

  function toSvg(text, sizePx = 120, quietZone = 2) {
    const matrix = encode(text);
    const n = matrix.length;
    const total = n + quietZone * 2;
    let path = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          path += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${path}" fill="#090a0f"/></svg>`;
  }

  function drawOnCanvas(ctx, text, x, y, sizePx, quietZone = 2) {
    const matrix = encode(text);
    const n = matrix.length;
    const total = n + quietZone * 2;
    const cell = sizePx / total;

    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, sizePx, sizePx);
    ctx.fillStyle = "#090a0f";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          ctx.fillRect(
            Math.floor(x + (c + quietZone) * cell),
            Math.floor(y + (r + quietZone) * cell),
            Math.ceil(cell),
            Math.ceil(cell)
          );
        }
      }
    }
    ctx.restore();
  }

  window.QRCodeGen = { encode, toSvg, drawOnCanvas };
})();
