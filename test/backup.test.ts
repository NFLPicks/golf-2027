import { describe, expect, it } from 'vitest';
import { crc32, restoreSql, toCsv, zip } from '../src/lib/backup';

describe('toCsv', () => {
  it('quotes commas, quotes and new lines; blanks for null', () => {
    expect(toCsv([{ a: 'x,y', b: 'say "hi"', c: null }, { a: 1, b: true, c: 'z' }])).toBe('a,b,c\r\n"x,y","say ""hi""",\r\n1,true,z\r\n');
  });
});

describe('restoreSql', () => {
  it('inserts in order, escapes quotes, skips existing rows and fixes counters', () => {
    const sql = restoreSql({ owner: [{ id: 3, name: "D'Angelo", paid: false, email: null }], season: [{ id: 2027, name: 'S' }] }, 'now');
    expect(sql.indexOf('insert into season')).toBeLessThan(sql.indexOf('insert into owner'));
    expect(sql).toContain("(3, 'D''Angelo', false, null)");
    expect(sql).toContain('overriding system value');
    expect(sql).toContain('on conflict do nothing;');
    expect(sql).toContain("setval(pg_get_serial_sequence('owner', 'id')");
  });
});

describe('zip', () => {
  it('knows the standard CRC', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('writes a zip with a central directory', () => {
    const z = zip([{ name: 'a.txt', text: 'hello' }, { name: 'b.csv', text: 'x' }]);
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
    expect(v.getUint16(z.length - 12, true)).toBe(2);
  });
});
