import { beforeEach, expect, test } from 'vitest';
import type { Product } from '@/features/catalog/data';
import { oftenSold, rememberSold } from './often';

const products = Array.from({ length: 25 }, (_, i) => ({
  id: `p${i}`,
  name: `Product ${i}`,
  active: i !== 3,
})) as Product[];

beforeEach(() => localStorage.clear());

test('most sold first, one count a sale, inactive products left out', () => {
  rememberSold(['p1', 'p2', 'p3', 'p4']);
  rememberSold(['p2', 'p2', 'p5']);
  rememberSold(['p5', 'p2']);
  expect(oftenSold(products).map((each) => each.id)).toEqual(['p2', 'p5', 'p1', 'p4']);
});

test('no shortcut for a short product list, or before enough is sold', () => {
  rememberSold(['p1', 'p2']);
  expect(oftenSold(products)).toEqual([]);
  rememberSold(['p4', 'p5']);
  expect(oftenSold(products)).toHaveLength(4);
  expect(oftenSold(products.slice(0, 19))).toEqual([]);
});

test('old habits fade, and a damaged note is ignored', () => {
  localStorage.setItem('pos.oftenSold', JSON.stringify({ p1: 199, p2: 9, p4: 8, p5: 7, p6: 1 }));
  rememberSold(['p1']);
  expect(JSON.parse(localStorage.getItem('pos.oftenSold') ?? '')).toEqual({
    p1: 100,
    p2: 4,
    p4: 4,
    p5: 3,
  });
  localStorage.setItem('pos.oftenSold', 'broken');
  expect(oftenSold(products)).toEqual([]);
});
