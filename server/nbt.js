// Минимальный ридер NBT (big-endian) + gzip — для servers.dat и level.dat.
import zlib from 'node:zlib';

const TAG = {
  End: 0, Byte: 1, Short: 2, Int: 3, Long: 4, Float: 5, Double: 6,
  ByteArray: 7, String: 8, List: 9, Compound: 10, IntArray: 11, LongArray: 12,
};

class Reader {
  constructor(buf) { this.b = buf; this.o = 0; }
  u8() { return this.b[this.o++]; }
  i8() { const v = this.b.readInt8(this.o); this.o += 1; return v; }
  i16() { const v = this.b.readInt16BE(this.o); this.o += 2; return v; }
  u16() { const v = this.b.readUInt16BE(this.o); this.o += 2; return v; }
  i32() { const v = this.b.readInt32BE(this.o); this.o += 4; return v; }
  i64() { const v = this.b.readBigInt64BE(this.o); this.o += 8; return v; }
  f32() { const v = this.b.readFloatBE(this.o); this.o += 4; return v; }
  f64() { const v = this.b.readDoubleBE(this.o); this.o += 8; return v; }
  str() { const n = this.u16(); const s = this.b.toString('utf8', this.o, this.o + n); this.o += n; return s; }
}

function readPayload(r, type) {
  switch (type) {
    case TAG.Byte: return r.i8();
    case TAG.Short: return r.i16();
    case TAG.Int: return r.i32();
    case TAG.Long: return r.i64();
    case TAG.Float: return r.f32();
    case TAG.Double: return r.f64();
    case TAG.ByteArray: { const n = r.i32(); const v = r.b.subarray(r.o, r.o + n); r.o += n; return v; }
    case TAG.String: return r.str();
    case TAG.List: {
      const et = r.u8(); const n = r.i32();
      const arr = [];
      for (let i = 0; i < n; i++) arr.push(readPayload(r, et));
      return arr;
    }
    case TAG.Compound: {
      const obj = {};
      for (;;) {
        const t = r.u8();
        if (t === TAG.End) break;
        const name = r.str();
        obj[name] = readPayload(r, t);
      }
      return obj;
    }
    case TAG.IntArray: { const n = r.i32(); const a = []; for (let i = 0; i < n; i++) a.push(r.i32()); return a; }
    case TAG.LongArray: { const n = r.i32(); const a = []; for (let i = 0; i < n; i++) a.push(r.i64()); return a; }
    default: throw new Error('Неизвестный NBT-тег: ' + type);
  }
}

/** Декодирует gzip-NBT → { name, value }. */
export function decodeNbt(buf) {
  let data = buf;
  if (buf[0] === 0x1f && buf[1] === 0x8b) data = zlib.gunzipSync(buf);
  const r = new Reader(data);
  const type = r.u8();
  if (type !== TAG.Compound) throw new Error('Корневой тег не compound');
  const name = r.str();
  return { name, value: readPayload(r, TAG.Compound) };
}

/** Читает servers.dat → [{ name, ip, icon? }] */
export function readServersDat(buf) {
  const { value } = decodeNbt(buf);
  const list = value.servers || [];
  return list.map((s, i) => ({
    idx: i,
    name: s.name || `Сервер ${i + 1}`,
    address: s.ip || '',
    icon: s.icon || '',
  }));
}

/** Читает level.dat → { levelName, version?, gametype? } */
export function readLevelDat(buf) {
  const { value } = decodeNbt(buf);
  const d = value.Data || value;
  return {
    levelName: d.LevelName || d.levelName || '',
    version: d.Version?.Name || d.version || '',
    gameType: d.GameType ?? d.gameType ?? null,
    lastPlayed: d.LastPlayed ? Number(d.LastPlayed) : null,
  };
}
