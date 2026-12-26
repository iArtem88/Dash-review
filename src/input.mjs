import {constants,openSync,closeSync,realpathSync,fstatSync,readSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {visit} from 'jsonc-parser';

function requireValue(condition,message) { if (!condition) throw Error(message); }

// Read only one bounded, stable file. Reject hard links and redirected parents.
export function readInput(path,limit,description) {
    const full=resolve(path);
    const check=info=>requireValue(info.isFile() && info.nlink===1 && info.size<=limit,
        description+' · нужен обычный файл до '+Math.floor(limit/1024)+' КиБ без ссылок');
    const initial=lstatSync(full);
    check(initial);
    requireValue(realpathSync(full)===full,description+' · путь содержит ссылку');
    const fd=openSync(full,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try {
        const unchanged=info=>requireValue(initial.ino===info.ino && initial.dev===info.dev &&
            initial.size===info.size && initial.ctimeMs===info.ctimeMs,description+' · файл изменился во время чтения');
        const info=fstatSync(fd);
        check(info);
        unchanged(info);
        const bytes=Buffer.alloc(info.size+1);
        let size=0;
        while (size<bytes.length) {
            const count=readSync(fd,bytes,size,bytes.length-size);
            if (!count) break;
            size+=count;
        }
        unchanged(fstatSync(fd));
        unchanged(lstatSync(full));
        requireValue(realpathSync(full)===full,description+' · путь изменился во время чтения');
        requireValue(size===info.size,description+' · размер изменился');
        return bytes.subarray(0,size);
    } finally { closeSync(fd); }
}

export function parseJson(bytes,{checkText=true,maxDepth=12,onText}={}) {
    const raw = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
    const stack = [];
    const enter = () => {
        requireValue(stack.length < maxDepth, 'Слишком глубокая структура JSON');
        stack.push(new Set());
    };
    const exit = () => stack.pop();
    visit(raw, {
        onObjectBegin:enter, onArrayBegin:enter, onArrayEnd:exit, onObjectEnd:exit,
        onObjectProperty(key) {
            const keys = stack.at(-1);
            requireValue(key.isWellFormed(), 'Некорректный ключ JSON');
            requireValue(!keys.has(key), 'Повторяющийся ключ JSON');
            keys.add(key);
        },
        onLiteralValue(value) {
            if (typeof value === 'number') requireValue(Number.isFinite(value),'Некорректное число');
            if (typeof value === 'string') onText?.(value);
            if (checkText && typeof value === 'string') {
                requireValue(value.trim() && value.isWellFormed() && !/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value), 'Проверьте текстовые поля документа');
            }
        },
        onError() { throw Error('Некорректный JSON'); }
    }, {disallowComments:true});
    return JSON.parse(raw);
}
