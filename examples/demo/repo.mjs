// A small sample repository with two commits, used by `dash-review demo`.
// The second commit implements a task: free shipping from 100 credits.
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,realpathSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';

const base = {
    'src/pricing.ts': `export const SHIPPING_FLAT = 40;

export interface Quote {
    subtotal: number;
    shipping: number;
    total: number;
}

export function quote(quantity: number, unitPrice: number): Quote {
    const subtotal = quantity * unitPrice;
    return { subtotal, shipping: SHIPPING_FLAT, total: subtotal + SHIPPING_FLAT };
}
`,
    'src/ledger.ts': `import type { Quote } from './pricing';

export interface LedgerEntry {
    orderId: number;
    amount: number;
    note: string;
}

export function ledgerEntries(orderId: number, quote: Quote): LedgerEntry[] {
    return [{ orderId, amount: quote.total, note: 'order total' }];
}
`,
    'src/orders.ts': `import { quote } from './pricing';
import { ledgerEntries, type LedgerEntry } from './ledger';

let nextId = 1;
export const ledger: LedgerEntry[] = [];

export function placeOrder(quantity: number, unitPrice: number) {
    if (!Number.isInteger(quantity) || quantity < 1) {
        throw new RangeError('quantity must be a positive integer');
    }
    const price = quote(quantity, unitPrice);
    const id = nextId++;
    ledger.push(...ledgerEntries(id, price));
    return { id, total: price.total };
}
`,
    'web/OrderForm.vue': `<script setup lang="ts">
import { computed, ref } from 'vue';

const quantity = ref(1);
const unitPrice = ref(50);
const subtotal = computed(() => quantity.value * unitPrice.value);

function formatMoney(value: number) {
    return value + ' cr';
}
</script>

<template>
    <form class="order-form">
        <label>Quantity <input v-model.number="quantity" type="number" min="1"></label>
        <label>Unit price <input v-model.number="unitPrice" type="number" min="1"></label>
        <p>Subtotal: {{ formatMoney(subtotal) }}</p>
        <button type="submit">Place order</button>
    </form>
</template>
`,
    'test/pricing.test.ts': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quote } from '../src/pricing';
import { ledgerEntries } from '../src/ledger';

test('adds flat shipping to the subtotal', () => {
    assert.equal(quote(1, 50).total, 90);
});

test('writes the order total to the ledger', () => {
    assert.deepEqual(ledgerEntries(1, quote(2, 50)).map(entry => entry.amount), [140]);
});
`
};

const head = {
    'src/pricing.ts': `export const SHIPPING_FLAT = 40;
export const FREE_SHIPPING_FROM = 100;

export interface Quote {
    subtotal: number;
    shipping: number;
    total: number;
}

export function shippingFor(subtotal: number): number {
    return subtotal >= FREE_SHIPPING_FROM ? 0 : SHIPPING_FLAT;
}

export function quote(quantity: number, unitPrice: number): Quote {
    const subtotal = quantity * unitPrice;
    const shipping = shippingFor(subtotal);
    return { subtotal, shipping, total: subtotal + shipping };
}
`,
    'src/ledger.ts': `import type { Quote } from './pricing';

export interface LedgerEntry {
    orderId: number;
    kind: 'goods' | 'shipping';
    amount: number;
}

export function ledgerEntries(orderId: number, quote: Quote): LedgerEntry[] {
    const entries: LedgerEntry[] = [{ orderId, kind: 'goods', amount: quote.subtotal }];
    if (quote.shipping > 0) {
        entries.push({ orderId, kind: 'shipping', amount: quote.shipping });
    }
    return entries;
}
`,
    'src/orders.ts': `import { quote } from './pricing';
import { ledgerEntries, type LedgerEntry } from './ledger';

let nextId = 1;
export const ledger: LedgerEntry[] = [];

export function placeOrder(quantity: number, unitPrice: number) {
    if (!Number.isInteger(quantity) || quantity < 1) {
        throw new RangeError('quantity must be a positive integer');
    }
    const price = quote(quantity, unitPrice);
    const id = nextId++;
    ledger.push(...ledgerEntries(id, price));
    return { id, total: price.total, shipping: price.shipping };
}
`,
    'web/OrderForm.vue': `<script setup lang="ts">
import { computed, ref } from 'vue';

const props = defineProps<{ freeShippingFrom: number }>();
const quantity = ref(1);
const unitPrice = ref(50);
const subtotal = computed(() => quantity.value * unitPrice.value);
const missing = computed(() => Math.max(0, props.freeShippingFrom - subtotal.value));

function formatMoney(value: number) {
    return value + ' cr';
}

function shippingHint() {
    return missing.value > 0 ? 'Add ' + formatMoney(missing.value) + ' for free shipping' : 'Free shipping applies';
}
</script>

<template>
    <form class="order-form">
        <label>Quantity <input v-model.number="quantity" type="number" min="1"></label>
        <label>Unit price <input v-model.number="unitPrice" type="number" min="1"></label>
        <p>Subtotal: {{ formatMoney(subtotal) }}</p>
        <p class="hint">{{ shippingHint() }}</p>
        <button type="submit">Place order</button>
    </form>
</template>
`,
    'test/pricing.test.ts': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quote, shippingFor } from '../src/pricing';
import { ledgerEntries } from '../src/ledger';

test('ships free from one hundred credits', () => {
    assert.equal(shippingFor(100), 0);
    assert.equal(quote(2, 50).total, 100);
});

test('keeps flat shipping below the threshold', () => {
    assert.equal(quote(1, 50).total, 90);
});

test('writes goods and shipping to the ledger', () => {
    assert.deepEqual(ledgerEntries(1, quote(2, 50)).map(entry => entry.kind), ['goods', 'shipping']);
});
`
};

export function demoRepo() {
    const repo = mkdtempSync(join(realpathSync(tmpdir()), 'dash-review-demo-'));
    const git = (...args) => execFileSync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd: repo, encoding: 'utf8', stdio: 'pipe',
        env: {PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_AUTHOR_NAME: 'Dash Review', GIT_AUTHOR_EMAIL: 'demo@example.invalid',
            GIT_COMMITTER_NAME: 'Dash Review', GIT_COMMITTER_EMAIL: 'demo@example.invalid',
            GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z'}
    }).trim();
    const write = tree => { for (const [path, text] of Object.entries(tree)) { mkdirSync(dirname(join(repo, path)), {recursive: true}); writeFileSync(join(repo, path), text); } };
    git('init', '--template=', '-b', 'main');
    write(base); git('add', '.'); git('commit', '-m', 'Flat shipping for every order');
    write(head); git('add', '.'); git('commit', '-m', 'SHOP-17: free shipping from 100 credits');
    return {repo, head: git('rev-parse', 'HEAD')};
}
