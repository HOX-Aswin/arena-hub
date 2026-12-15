// Lightweight zero-dependency MessagePack binary encoder/decoder
// Used across all modular game plug-ins for compact real-time packet framing.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type MsgPackValue =
  | null
  | boolean
  | number
  | string
  | Uint8Array
  | MsgPackValue[]
  | { [key: string]: MsgPackValue | undefined };

class ByteWriter {
  private buf: Uint8Array;
  private view: DataView;
  private len = 0;

  constructor(initialCapacity = 256) {
    this.buf = new Uint8Array(initialCapacity);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(extra: number): void {
    const needed = this.len + extra;
    if (needed <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < needed) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.len), 0);
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  public u8(v: number): void {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
  }

  public i8(v: number): void {
    this.ensure(1);
    this.view.setInt8(this.len, v);
    this.len += 1;
  }

  public u16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.len, v, false);
    this.len += 2;
  }

  public i16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.len, v, false);
    this.len += 2;
  }

  public u32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.len, v >>> 0, false);
    this.len += 4;
  }

  public i32(v: number): void {
    this.ensure(4);
    this.view.setInt32(this.len, v | 0, false);
    this.len += 4;
  }

  public f64(v: number): void {
    this.ensure(8);
    this.view.setFloat64(this.len, v, false);
    this.len += 8;
  }

  public bytes(src: Uint8Array): void {
    this.ensure(src.byteLength);
    this.buf.set(src, this.len);
    this.len += src.byteLength;
  }

  public finish(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

function writeValue(w: ByteWriter, val: MsgPackValue | undefined): void {
  if (val === null || val === undefined) {
    w.u8(0xc0);
    return;
  }

  if (typeof val === 'boolean') {
    w.u8(val ? 0xc3 : 0xc2);
    return;
  }

  if (typeof val === 'number') {
    if (Number.isInteger(val) && Number.isSafeInteger(val)) {
      if (val >= 0) {
        if (val <= 0x7f) {
          w.u8(val);
          return;
        }
        if (val <= 0xff) {
          w.u8(0xcc);
          w.u8(val);
          return;
        }
        if (val <= 0xffff) {
          w.u8(0xcd);
          w.u16(val);
          return;
        }
        if (val <= 0xffffffff) {
          w.u8(0xce);
          w.u32(val);
          return;
        }
      } else {
        if (val >= -32) {
          w.u8(val & 0xff);
          return;
        }
        if (val >= -128) {
          w.u8(0xd0);
          w.i8(val);
          return;
        }
        if (val >= -32768) {
          w.u8(0xd1);
          w.i16(val);
          return;
        }
        if (val >= -2147483648) {
          w.u8(0xd2);
          w.i32(val);
          return;
        }
      }
    }
    w.u8(0xcb);
    w.f64(val);
    return;
  }

  if (typeof val === 'string') {
    const encoded = textEncoder.encode(val);
    const len = encoded.byteLength;
    if (len <= 31) {
      w.u8(0xa0 | len);
    } else if (len <= 0xff) {
      w.u8(0xd9);
      w.u8(len);
    } else if (len <= 0xffff) {
      w.u8(0xda);
      w.u16(len);
    } else {
      w.u8(0xdb);
      w.u32(len);
    }
    w.bytes(encoded);
    return;
  }

  if (val instanceof Uint8Array) {
    const len = val.byteLength;
    if (len <= 0xff) {
      w.u8(0xc4);
      w.u8(len);
    } else if (len <= 0xffff) {
      w.u8(0xc5);
      w.u16(len);
    } else {
      w.u8(0xc6);
      w.u32(len);
    }
    w.bytes(val);
    return;
  }

  if (Array.isArray(val)) {
    const len = val.length;
    if (len <= 15) {
      w.u8(0x90 | len);
    } else if (len <= 0xffff) {
      w.u8(0xdc);
      w.u16(len);
    } else {
      w.u8(0xdd);
      w.u32(len);
    }
    for (let i = 0; i < len; i++) {
      writeValue(w, val[i]);
    }
    return;
  }

  if (typeof val === 'object') {
    const entries = Object.entries(val).filter(([, v]) => v !== undefined);
    const len = entries.length;
    if (len <= 15) {
      w.u8(0x80 | len);
    } else if (len <= 0xffff) {
      w.u8(0xde);
      w.u16(len);
    } else {
      w.u8(0xdf);
      w.u32(len);
    }
    for (let i = 0; i < len; i++) {
      const [k, v] = entries[i];
      writeValue(w, k);
      writeValue(w, v);
    }
    return;
  }

  w.u8(0xc0);
}

export function packMsg(value: MsgPackValue): Uint8Array {
  const w = new ByteWriter();
  writeValue(w, value);
  return w.finish();
}

class ByteReader {
  private readonly view: DataView;
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  public read(): MsgPackValue {
    if (this.offset >= this.bytes.byteLength) return null;
    const prefix = this.bytes[this.offset++];

    if (prefix <= 0x7f) return prefix;
    if (prefix >= 0xe0) return prefix - 256;

    if ((prefix & 0xe0) === 0xa0) {
      return this.readStr(prefix & 0x1f);
    }
    if ((prefix & 0xf0) === 0x90) {
      return this.readArray(prefix & 0x0f);
    }
    if ((prefix & 0xf0) === 0x80) {
      return this.readMap(prefix & 0x0f);
    }

    switch (prefix) {
      case 0xc0:
        return null;
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4:
        return this.readBin(this.u8());
      case 0xc5:
        return this.readBin(this.u16());
      case 0xc6:
        return this.readBin(this.u32());
      case 0xca: {
        const v = this.view.getFloat32(this.offset, false);
        this.offset += 4;
        return v;
      }
      case 0xcb: {
        const v = this.view.getFloat64(this.offset, false);
        this.offset += 8;
        return v;
      }
      case 0xcc:
        return this.u8();
      case 0xcd:
        return this.u16();
      case 0xce:
        return this.u32();
      case 0xd0:
        return this.i8();
      case 0xd1:
        return this.i16();
      case 0xd2:
        return this.i32();
      case 0xd9:
        return this.readStr(this.u8());
      case 0xda:
        return this.readStr(this.u16());
      case 0xdb:
        return this.readStr(this.u32());
      case 0xdc:
        return this.readArray(this.u16());
      case 0xdd:
        return this.readArray(this.u32());
      case 0xde:
        return this.readMap(this.u16());
      case 0xdf:
        return this.readMap(this.u32());
      default:
        return null;
    }
  }

  private u8(): number {
    const v = this.bytes[this.offset];
    this.offset += 1;
    return v;
  }

  private i8(): number {
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  private u16(): number {
    const v = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return v;
  }

  private i16(): number {
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  private u32(): number {
    const v = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return v;
  }

  private i32(): number {
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  private readStr(len: number): string {
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return textDecoder.decode(slice);
  }

  private readBin(len: number): Uint8Array {
    const slice = this.bytes.slice(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  private readArray(len: number): MsgPackValue[] {
    const out: MsgPackValue[] = new Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = this.read();
    }
    return out;
  }

  private readMap(len: number): Record<string, MsgPackValue> {
    const obj: Record<string, MsgPackValue> = {};
    for (let i = 0; i < len; i++) {
      const k = String(this.read());
      obj[k] = this.read();
    }
    return obj;
  }
}

export function unpackMsg<T = MsgPackValue>(bytes: Uint8Array): T {
  return new ByteReader(bytes).read() as T;
}
