// The walkthrough shown by `dash-review demo`, in the three interface languages.
// Structure is shared; only the wording differs.
// The title of a task chapter names the agreed criterion: the Summary lists the criteria by these titles.
const words = {
    en: {
        title: 'Free shipping from 100 credits',
        source: 'Sample task. Orders of 100 credits or more ship for free. The order form tells the buyer how much is missing. The ledger keeps goods and shipping as separate entries.',
        checks: ['Free shipping at the threshold', 'Flat shipping below the threshold', 'Ledger entries'],
        brief: [
            ['Orders from 100 credits ship free', 'Flat price',
                'Today every order pays forty credits for shipping, whatever its size. The task asks to waive it from one hundred credits. Which side of the boundary does an order of exactly one hundred fall on?',
                'The quote adds the flat price without looking at the subtotal.'],
            ['Goods and shipping as separate ledger entries', 'Ledger',
                'The ledger stores a single amount per order. To see how much shipping was waived, goods and shipping must become separate entries.',
                'Before the change the entry holds the order total and a free-text note.'],
            ['The form says how much is missing', 'Order form',
                'The buyer sees only the subtotal. The task asks for a hint that says how much to add to get free shipping.',
                'The form has no knowledge of the threshold yet.']
        ],
        result: [
            ['The threshold rule', 'Shipping rule',
                'A new function decides the shipping price. From one hundred credits it returns zero, below that the flat price. The comparison is inclusive, so exactly one hundred ships for free.',
                'Red lines were removed, green lines were added.',
                'The threshold is a constant in the same file. Nothing reads it from configuration.',
                ['Order', 'Tests'], ['The order now returns the shipping price too.', 'Both sides of the boundary are covered.']],
            ['Separate ledger entries', 'Ledger',
                'Goods and shipping are written as two entries. When shipping is free, the shipping entry is left out instead of being written as zero.',
                'Compare with the previous version in the Before view.',
                'Is a missing entry what accounting expects, or should a zero entry be kept? The task text does not say.',
                ['Entry type'], ['The free-text note was replaced with a fixed kind.']],
            ['Hint in the order form', 'Order form',
                'The form computes how much is missing and shows a hint. Once the threshold is reached it says that free shipping applies.',
                'The threshold comes in as a property of the component.',
                'Nobody passes this property yet. The page that renders the form is not part of this change.',
                ['Template'], ['The hint is rendered under the subtotal.']],
            ['Check: free at the threshold'], ['Check: flat price below'], ['Check: ledger entries']
        ]
    },
    ru: {
        title: 'Бесплатная доставка от 100 кредитов',
        source: 'Учебная задача. Заказы от 100 кредитов доставляются бесплатно. Форма заказа подсказывает покупателю, сколько не хватает. В журнале товары и доставка записываются отдельно.',
        checks: ['Бесплатная доставка на пороге', 'Платная доставка ниже порога', 'Записи журнала'],
        brief: [
            ['Доставка бесплатна от 100 кредитов', 'Фиксированная цена',
                'Сейчас каждый заказ платит сорок кредитов за доставку, каким бы он ни был. Задача просит отменить плату от ста кредитов. По какую сторону границы окажется заказ ровно на сто?',
                'Расчёт добавляет фиксированную цену и не смотрит на сумму заказа.'],
            ['Товары и доставка — отдельные записи журнала', 'Журнал',
                'Журнал хранит одну сумму на заказ. Чтобы видеть, сколько доставки было подарено, товары и доставка должны стать отдельными записями.',
                'До изменения запись содержит итог заказа и произвольную заметку.'],
            ['Форма подсказывает, сколько не хватает', 'Форма заказа',
                'Покупатель видит только сумму товаров. Задача просит подсказку: сколько добавить, чтобы доставка стала бесплатной.',
                'Форма пока ничего не знает о пороге.']
        ],
        result: [
            ['Правило порога', 'Правило доставки',
                'Цену доставки теперь определяет новая функция. От ста кредитов она возвращает ноль, ниже порога — фиксированную цену. Сравнение включает границу, поэтому заказ ровно на сто доставляется бесплатно.',
                'Красные строки удалены, зелёные добавлены.',
                'Порог записан константой в том же файле. Из настроек его никто не читает.',
                ['Заказ', 'Тесты'], ['Заказ теперь возвращает и цену доставки.', 'Проверены обе стороны границы.']],
            ['Отдельные записи журнала', 'Журнал',
                'Товары и доставка пишутся двумя записями. Когда доставка бесплатна, запись о доставке не создаётся вовсе, а не пишется с нулём.',
                'Сравните с прежней версией в режиме «До».',
                'Отсутствие записи — это то, чего ждёт бухгалтерия, или нужна запись с нулём? В тексте задачи этого нет.',
                ['Вид записи'], ['Произвольная заметка заменена фиксированным видом.']],
            ['Подсказка в форме заказа', 'Форма заказа',
                'Форма считает, сколько не хватает, и показывает подсказку. Когда порог достигнут, она сообщает, что доставка бесплатна.',
                'Порог приходит в компонент как свойство.',
                'Это свойство пока никто не передаёт. Страница, которая показывает форму, в изменение не вошла.',
                ['Шаблон'], ['Подсказка выводится под суммой.']],
            ['Проверка: бесплатно на пороге'], ['Проверка: платно ниже порога'], ['Проверка: записи журнала']
        ]
    },
    uk: {
        title: 'Безкоштовна доставка від 100 кредитів',
        source: 'Навчальна задача. Замовлення від 100 кредитів доставляються безкоштовно. Форма замовлення підказує покупцеві, скільки бракує. У журналі товари й доставка записуються окремо.',
        checks: ['Безкоштовна доставка на порозі', 'Платна доставка нижче порога', 'Записи журналу'],
        brief: [
            ['Доставка безкоштовна від 100 кредитів', 'Фіксована ціна',
                'Зараз кожне замовлення платить сорок кредитів за доставку, хоч би яким воно було. Задача просить скасувати плату від ста кредитів. По який бік межі опиниться замовлення рівно на сто?',
                'Розрахунок додає фіксовану ціну й не дивиться на суму замовлення.'],
            ['Товари й доставка — окремі записи журналу', 'Журнал',
                'Журнал зберігає одну суму на замовлення. Щоб бачити, скільки доставки було подаровано, товари й доставка мають стати окремими записами.',
                'До зміни запис містить підсумок замовлення і довільну нотатку.'],
            ['Форма підказує, скільки бракує', 'Форма замовлення',
                'Покупець бачить лише суму товарів. Задача просить підказку: скільки додати, щоб доставка стала безкоштовною.',
                'Форма поки нічого не знає про поріг.']
        ],
        result: [
            ['Правило порога', 'Правило доставки',
                'Ціну доставки тепер визначає нова функція. Від ста кредитів вона повертає нуль, нижче порога — фіксовану ціну. Порівняння включає межу, тому замовлення рівно на сто доставляється безкоштовно.',
                'Червоні рядки видалено, зелені додано.',
                'Поріг записано константою в тому самому файлі. З налаштувань його ніхто не читає.',
                ['Замовлення', 'Тести'], ['Замовлення тепер повертає і ціну доставки.', 'Перевірено обидва боки межі.']],
            ['Окремі записи журналу', 'Журнал',
                'Товари й доставка пишуться двома записами. Коли доставка безкоштовна, запис про доставку не створюється зовсім, а не пишеться з нулем.',
                'Порівняйте з попередньою версією в режимі «До».',
                'Відсутність запису — це те, чого чекає бухгалтерія, чи потрібен запис із нулем? У тексті задачі цього немає.',
                ['Вид запису'], ['Довільну нотатку замінено фіксованим видом.']],
            ['Підказка у формі замовлення', 'Форма замовлення',
                'Форма рахує, скільки бракує, і показує підказку. Коли поріг досягнуто, вона повідомляє, що доставка безкоштовна.',
                'Поріг надходить у компонент як властивість.',
                'Цю властивість поки ніхто не передає. Сторінка, що показує форму, до зміни не ввійшла.',
                ['Шаблон'], ['Підказка виводиться під сумою.']],
            ['Перевірка: безкоштовно на порозі'], ['Перевірка: платно нижче порога'], ['Перевірка: записи журналу']
        ]
    }
};

const scopes = {
    free: 'pricing.test.ts::ships free from one hundred credits',
    flat: 'pricing.test.ts::keeps flat shipping below the threshold',
    ledger: 'pricing.test.ts::writes goods and shipping to the ledger'
};

export const languages = Object.keys(words);

export function demoStory(lang = 'en') {
    const w = words[lang] ?? words.en, [b1, b2, b3] = w.brief, [r1, r2, r3, c1, c2, c3] = w.result;
    const brief = ([title, label, text, note], path, symbol) => ({title, label, text, note, path, symbol, view: 'before'});
    const tabs = (labels, notes, targets) => targets.map(([path, at, view], i) => ({path, ...(typeof at === 'number' ? {line: at} : {symbol: at}), view, label: labels[i], note: notes[i]}));
    // `verdict` is the author's own claim about the chapter: left out, the chapter says the criterion is done.
    const result = ([title, label, text, note, detail, labels, notes], criterion, path, symbol, targets, verdict) =>
        ({criterion, verdict, title, label, text, note, detail, path, symbol, view: 'diff', tabs: tabs(labels, notes, targets)});
    return {
        version: 1,
        lang,
        project: 'Corner Shop',
        task: 'SHOP-17',
        title: w.title,
        source: w.source,
        base: 'HEAD~1',
        head: 'HEAD',
        files: ['src/pricing.ts', 'src/ledger.ts', 'src/orders.ts', 'web/OrderForm.vue', 'test/pricing.test.ts'],
        checks: Object.entries(scopes).map(([ref, scope], i) => ({name: w.checks[i], ref, scope})),
        brief: [
            brief(b1, 'src/pricing.ts', 'quote'),
            brief(b2, 'src/ledger.ts', 'ledgerEntries'),
            brief(b3, 'web/OrderForm.vue', 'formatMoney')
        ],
        result: [
            result(r1, 1, 'src/pricing.ts', 'shippingFor', [['src/orders.ts', 'placeOrder', 'diff'], ['test/pricing.test.ts', 6, 'after']]),
            result(r2, 2, 'src/ledger.ts', 'ledgerEntries', [['src/ledger.ts', 'LedgerEntry', 'diff']]),
            // The hint is written, but no page passes the threshold to the form: the author says so instead of claiming it done.
            result(r3, 3, 'web/OrderForm.vue', 'shippingHint', [['web/OrderForm.vue', 'formatMoney', 'after']], 'partial'),
            {criterion: 1, title: c1[0], check: 'free', path: 'test/pricing.test.ts', line: 6},
            {criterion: 1, title: c2[0], check: 'flat', path: 'test/pricing.test.ts', line: 11},
            {criterion: 2, title: c3[0], check: 'ledger', path: 'test/pricing.test.ts', line: 15}
        ]
    };
}

// The report a test runner would have written for the second commit. The last test fails on purpose:
// it still expects a shipping entry for an order that now ships for free.
export function demoEvidence(revision) {
    return {
        version: 1, revision, observedAt: '2026-01-01T00:00:00Z', run: 'demo',
        tests: Object.entries(scopes).map(([id, scope]) => ({id, scope, status: id === 'ledger' ? 'failed' : 'passed'}))
    };
}
