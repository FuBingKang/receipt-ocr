/**
 * 展示层投影测试：6 字段收窄 + 商场启发式提取
 *
 * 这一层是只读投影，不碰 ReceiptV2 契约与 KIE 链路。
 * 断言分两类：
 *   1. 商场提取的六种边界（含门牌噪声、英文品牌、业态词误判）
 *   2. 三张真票夹具投影出的 6 字段，金额取实付、日期时间拆开
 */
import { describe, expect, it } from 'vitest';
import {
  extractMall,
  projectReceipt,
  splitDateTime,
  type ReceiptSummary,
} from '../src/schema/projection';
import { extractReceiptV2 } from '../src/extract/v2/pipeline';
import { ARABICA, ILDG, ZORBA } from './fixtures/receipts';

describe('extractMall：从地址 / 店名启发式提取商场', () => {
  it('地址优先：从完整地址里取商场名', () => {
    expect(extractMall('上海市浦东新区东育路500弄1-9 前滩太古里 木区 L1-40', '% Arabica'))
      .toBe('前滩太古里');
  });

  it('地址里没有商场时回退到店名', () => {
    expect(extractMall('浦东新区东育路500弄1-9号(C-L3-01)号', 'ILDG前滩太古里店'))
      .toBe('前滩太古里');
  });

  it('剥掉门牌号残留：588号前滩太古里 → 前滩太古里', () => {
    expect(extractMall('东育路588号前滩太古里石区B1/E 5-81-20', 'ZORBA男士形象设计'))
      .toBe('前滩太古里');
  });

  it('识别英文商场品牌并统一大写', () => {
    expect(extractMall('北京市西城区金融大街甲x号SKP', '某店')).toBe('SKP');
  });

  it('识别国金中心这类带「中心」后缀的商场', () => {
    expect(extractMall('上海市浦东新区世纪大道100号国金中心', '某店')).toBe('国金中心');
  });

  it('业态词「设计中心」不误判为商场', () => {
    expect(extractMall('', '设计中心')).toBe('');
  });
});

describe('splitDateTime：ISO 本地时间拆日期与时间', () => {
  it('正常 ISO 时间拆成两段', () => {
    expect(splitDateTime('2026-11-12T12:16:42')).toEqual({ date: '2026-11-12', time: '12:16:42' });
  });

  it('空格分隔的票面时间也能拆', () => {
    expect(splitDateTime('2026-11-22 19:30')).toEqual({ date: '2026-11-22', time: '19:30:00' });
    expect(splitDateTime('2026-11-22T19:30:18')).toEqual({ date: '2026-11-22', time: '19:30:18' });
  });

  it('空值 / 无法解析时不抛错', () => {
    expect(splitDateTime(null)).toEqual({ date: '', time: '' });
    expect(splitDateTime('bad')).toEqual({ date: 'bad', time: '' });
  });
});

describe('projectReceipt：三张真票投影出用户关心的 6 字段', () => {
  const summaryOf = (fixture: Parameters<typeof extractReceiptV2>[0]): ReceiptSummary =>
    projectReceipt(extractReceiptV2(fixture));

  it('% Arabica：141-15=126，前滩太古里', () => {
    expect(summaryOf(ARABICA)).toEqual({
      mall: '前滩太古里',
      shop: 'Arabica上海线下活动店',
      date: '2026-11-12',
      time: '12:16:42',
      serialNo: '42411261112164296850060003',
      amount: '126.00',
    });
  });

  it('ILDG：65-5=60，店名兜底提取商场', () => {
    expect(summaryOf(ILDG)).toEqual({
      mall: '前滩太古里',
      shop: 'ILDG前滩太古里店',
      date: '2026-11-22',
      time: '19:30:18',
      serialNo: 'D00317021509908468480',
      amount: '60.00',
    });
  });

  it('ZORBA：157 团购无调整，地址门牌噪声被剥掉', () => {
    expect(summaryOf(ZORBA)).toEqual({
      mall: '前滩太古里',
      shop: 'ZORBA男士形象设计',
      date: '2026-11-21',
      time: '21:20:00',
      serialNo: '0062611210008',
      amount: '157.00',
    });
  });

  it('6 字段齐全且都是字符串（无 undefined / NaN）', () => {
    for (const fixture of [ARABICA, ILDG, ZORBA]) {
      const s = summaryOf(fixture);
      expect(Object.keys(s).sort()).toEqual(
        ['amount', 'date', 'mall', 'serialNo', 'shop', 'time'].sort(),
      );
      for (const value of Object.values(s)) expect(typeof value).toBe('string');
    }
  });
});
