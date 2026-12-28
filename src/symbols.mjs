import PhpParser from 'php-parser';
import {phpLanguage} from '@codemirror/lang-php';
import {javascriptLanguage, jsxLanguage, typescriptLanguage, tsxLanguage} from '@codemirror/lang-javascript';
import {treeLanguages} from './declarations.mjs';
import {t} from './messages.mjs';

const {python,go,java,rust,cpp} = treeLanguages;
const languages = new Map([
    ['php',phpLanguage], ['js',javascriptLanguage], ['jsx',jsxLanguage],
    ['ts',typescriptLanguage], ['tsx',tsxLanguage], ['vue','vue'],
    ['py',python], ['pyi',python], ['go',go], ['java',java], ['rs',rust],
    ...['c','h','cc','cpp','cxx','hpp','hh','hxx'].map(extension=>[extension,cpp])
]);
const containers = new Set(['ClassDeclaration','TraitDeclaration','EnumDeclaration','InterfaceDeclaration']);
const phpContainers = new Set(['class','interface','trait','enum']);
const maxSymbol = 1024;
const anonymous = 'class@anonymous';
const identifier = /^#?[$_\p{ID_Start}][$_\p{ID_Continue}]*$/u;
const phpName = /^[_\p{ID_Start}][_\p{ID_Continue}]*(?:\\[_\p{ID_Start}][_\p{ID_Continue}]*)*$/u;
// The CodeMirror grammar rejects part of valid modern PHP. Such files are indexed by this parser instead.
const phpParser = new PhpParser({parser:{extractDoc:false, suppressErrors:false}, ast:{withPositions:true}});

function languageFor(path) {
    const ext = /\.(\w+)$/.exec(path)?.[1].toLowerCase().replace(/^[cm](?=[jt]s$)/,'');
    const language = languages.get(ext);
    if (!language) throw Error(t('symbols.fileType'));
    return language;
}

function children(node, visit) {
    for (let child=node?.firstChild; child; child=child.nextSibling) visit(child);
}

// A record is [key, offset of the name, trusted, start and end of the declaration, container].
function record(records,prefix,id,from,trusted,start,end,container) {
    if (id.length+prefix.length>maxSymbol || !identifier.test(id)) return;
    records.push([prefix+id,from,trusted,start,end,container]);
    return prefix+id;
}

// Builds key → line. null marks a name that must not be resolved. Offsets and string indexes both use UTF-16.
function toIndex(text,records) {
    const index = new Map(), unnamed = records.filter(([key])=>key===anonymous).length;
    let nextBreak = text.indexOf('\n'), line = 1;
    for (const [key,from,trusted] of records.sort((a,b)=>a[1]-b[1])) {
        while (nextBreak!==-1 && nextBreak<from) {
            line++;
            nextBreak = text.indexOf('\n',nextBreak+1);
        }
        // Multiple declarations (including overloads and accessors) must stay ambiguous.
        // Several anonymous classes cannot be told apart, so none of their methods is addressable.
        index.set(key,index.has(key) || !trusted || unnamed>1 && key.startsWith(anonymous) ? null : line);
    }
    index.records = records;
    return index;
}

// Must produce the same records as declarations() does for PHP that both parsers accept.
function phpDeclarations(text) {
    let program;
    try { program = phpParser.parseCode(text,''); }
    catch { throw Error(t('symbols.syntax')); }
    const records = [];
    // The range of a declaration as the grammar reports it: with attributes and the semicolon of a bodiless method.
    function span({loc,attrGroups=[],body}) {
        const semicolon = /\s*;/y;
        semicolon.lastIndex = loc.end.offset;
        return [Math.min(loc.start.offset,...attrGroups.map(group=>group.loc.start.offset)),
            body===null && semicolon.test(text) ? semicolon.lastIndex : loc.end.offset];
    }
    const add = (node,prefix) => typeof node.name?.name==='string' && record(records,prefix,node.name.name,
        node.name.loc.start.offset,true,...span(node),phpContainers.has(node.kind));
    const members = (body,prefix) => body.forEach(member=>member.kind==='method' && add(member,prefix));
    function declaration(node,prefix) {
        if (node.kind==='if') {
            for (const branch of [node.body,node.alternate]) {
                if (branch?.kind==='block') branch.children.forEach(child=>declaration(child,prefix));
                else if (branch?.kind==='if') declaration(branch,prefix);
            }
        } else if (node.kind==='function') add(node,prefix);
        else if (phpContainers.has(node.kind)) {
            const parent = add(node,prefix);
            if (parent) members(node.body,parent+'::');
        }
    }
    for (const node of program.children) {
        // The global namespace block is reported as [''].
        const name = node.kind==='namespace' ? String(node.name) : '';
        if (name && !phpName.test(name)) throw Error(t('symbols.namespace'));
        (node.kind==='namespace' ? node.children : [node]).forEach(child=>declaration(child,name ? name+'\\' : ''));
    }
    // Anonymous classes are expressions and can sit at any depth.
    for (const pending=[program]; pending.length;) {
        const node = pending.pop();
        if (!node || typeof node!=='object') continue;
        if (node.kind==='class' && node.isAnonymous) {
            records.push([anonymous,node.loc.start.offset,true,node.loc.start.offset,node.loc.end.offset,true]);
            members(node.body,anonymous+'::');
        }
        for (const key in node) if (key!=='loc') pending.push(node[key]);
    }
    return toIndex(text,records);
}

function declarations(language,text) {
    const php = language===phpLanguage;
    const tree = language.parser.parse(text);
    const errors = [], brackets = [], unnamed = [];
    let open = 0;
    const bracket = (at,step) => { brackets.push([at,step]); open += step; };
    tree.iterate({enter(node) {
        const {from,to,name} = node;
        if (node.type.isError) errors.push({from,to,depth:open});
        else if (name.length===1 && '([{'.includes(name)) bracket(from,1);
        else if (name.length===1 && ')]}'.includes(name)) bracket(from,-1);
        else if (name==='NewExpression' && node.node.getChild('DeclarationList')) unnamed.push(node.node);
        // JSX text cannot hold a literal brace. The grammar leaves one there when it fails to close {/* … */}.
        else if (name==='JSXText') for (const brace of text.slice(from,to).matchAll(/[{}]/g)) {
            bracket(from+brace.index,brace[0]==='{' ? 1 : -1);
        }
    }});
    if (errors.length && php) return phpDeclarations(text);
    const records = [];
    const nameOf = node => node ? text.slice(node.from,node.to) : '';
    // Bracket depth before an offset, counted from tokens alone. Offsets must not decrease between calls.
    let depth = 0, counted = 0;
    function depthAt(offset) {
        for (; counted<brackets.length && brackets[counted][0]<offset; counted++) depth += brackets[counted][1];
        return depth;
    }
    // A tree with errors is a guess. A name in it is trusted only when the damage is provably elsewhere:
    // the brackets of the file balance, the name sits at the bracket depth that the tree claims, there is
    // no error from the start of the statement to the end of its header, and the previous statement is not
    // damaged at its own level: such a statement may really continue into this one, unless a semicolon ends it.
    function trusted(statement,name,level,end=name.to) {
        if (!errors.length) return true;
        let previous = statement.prevSibling;
        while (previous?.name.endsWith('Comment')) previous = previous.prevSibling;
        const loose = previous && previous.lastChild?.name!==';' && errors.some(({from,to,depth})=>
            depth===level && from>=previous.from && to<=previous.to && to>previous.from);
        return !open && !loose && depthAt(name.from)===level && !errors.some(({from,to})=>from<=end && to>=statement.from);
    }
    function add(name,prefix,node,statement,level,sound=true,end) {
        return name && record(records,prefix,nameOf(name),name.from,sound && trusted(statement,name,level,end),
            node.from,node.to,containers.has(node.name));
    }
    // A damaged property or binding may be a method or a function that the tree no longer shows.
    // Its name is recorded as unusable, so that a clean namesake does not pass for the only declaration.
    function distrust(node,prefix,...types) {
        if (!errors.some(({from,to})=>from>=node.from && to<=node.to)) return;
        children(node,child=>types.includes(child.name) &&
            record(records,prefix,nameOf(child),child.from,false,node.from,node.to,false));
    }
    function members(body,prefix,sound) {
        children(body,member=>{
            const name = member.getChild('Name') ?? member.getChild('PropertyDefinition') ??
                member.getChild('PrivatePropertyDefinition');
            if (member.name!=='MethodDeclaration' && member.name!=='MethodType') {
                distrust(member,prefix,'PropertyDefinition','PrivatePropertyDefinition');
            // The grammar reads a generic construct signature, new <T>(): X, as a method called new.
            } else if (member.name!=='MethodType' || nameOf(name)!=='new') add(name,prefix,member,member,1,sound);
        });
    }
    function declaration(node,prefix,statement=node) {
        if (node.name==='FunctionDefinition' || node.name==='FunctionDeclaration') {
            add(node.getChild('Name') ?? node.getChild('VariableDefinition'),prefix,node,statement,0);
        } else if (node.name==='VariableDeclaration') {
            const value = node.getChild('ArrowFunction') ?? node.getChild('FunctionExpression');
            // The header of a binding reaches its value. A cut arrow function must still show => or a return type.
            if (value && !node.getChild(',') && (value.name==='FunctionExpression' || value.getChild('Arrow') ||
                value.getChild('TypeAnnotation'))) add(node.getChild('VariableDefinition'),prefix,node,statement,0,true,value.from);
            else distrust(node,prefix,'VariableDefinition');
        } else if (node.name==='TypeAliasDeclaration') {
            add(node.getChild('TypeDefinition'),prefix,node,statement,0);
        } else if (containers.has(node.name)) {
            const parent = add(node.getChild('Name') ?? node.getChild('VariableDefinition') ?? node.getChild('TypeDefinition'),
                prefix,node,statement,0);
            if (!parent) return;
            members(node.getChild('DeclarationList') ?? node.getChild('EnumBody') ??
                node.getChild('ClassBody') ?? node.getChild('ObjectType'),parent+'::',records.at(-1)[2]);
        } else if (php && node.name==='IfStatement') {
            // Conditional declarations, such as helpers guarded by function_exists().
            children(node,branch=>{
                if (branch.name==='Block' || branch.name==='ColonBlock') children(branch,child=>declaration(child,prefix));
                else if (branch.name==='IfStatement') declaration(branch,prefix);
            });
        }
    }
    let scope = '';
    children(tree.topNode,node=>{
        if (node.name==='NamespaceDefinition') {
            const name = nameOf(node.getChild('QualifiedName') ?? node.getChild('Name'));
            if (name && !phpName.test(name)) throw Error(t('symbols.namespace'));
            const prefix = name ? name+'\\' : '';
            const block = node.getChild('Block');
            if (block) children(block,child=>declaration(child,prefix));
            else scope = prefix;
        } else if (node.name==='ExportDeclaration') {
            children(node,child=>declaration(child,'',node));
        } else declaration(node,scope);
    });
    for (const node of unnamed) {
        const from = node.getChild('class').from;
        records.push([anonymous,from,true,from,node.to,true]);
        members(node.getChild('DeclarationList'),anonymous+'::',true);
    }
    const index = toIndex(text,records);
    // Absence of a name proves nothing when the tree has errors.
    index.partial = errors.length>0;
    return index;
}

// Top-level <script> blocks of a Vue single-file component. As in Vue, any top-level block except
// <template> is raw text up to its closing tag and nested <template> elements are balanced.
function scriptBlocks(text) {
    const blocks = [], tag = /<!--|<(\/?)([a-z][\w-]*)/gi;
    let depth = 0;
    for (let match; (match = tag.exec(text));) {
        const [,close,name=''] = match, from = tag.lastIndex;
        let end = name ? from : text.indexOf('-->',from);
        // A tag ends at the first > outside quotes.
        for (let quote=''; name && end<text.length && (quote || text[end]!=='>'); end++) {
            if (quote ? text[end]===quote : text[end]==='"' || text[end]==="'") quote = quote ? '' : text[end];
        }
        if (end<0 || end>=text.length) break;
        tag.lastIndex = end+1;
        const attributes = text.slice(from,end), block = name.toLowerCase();
        if (!name || attributes.endsWith('/')) continue;
        if (block==='template') depth += close ? -1 : 1;
        else if (!depth && !close) {
            const closing = new RegExp('</'+block+'\\s*>','gi');
            closing.lastIndex = end+1;
            const to = closing.exec(text)?.index;
            if (to===undefined) break;
            const lang = /(?:^|\s)lang\s*=\s*["']?([^\s"']*)/i.exec(attributes)?.[1].toLowerCase() ?? 'js';
            if (block==='script' && /^[jt]sx?$/.test(lang)) blocks.push({language:languages.get(lang),from:end+1,to});
            tag.lastIndex = to;
        }
    }
    return blocks;
}

function vueDeclarations(text) {
    const merged = new Map();
    merged.partial = false;
    merged.records = [];
    let shift = 0, counted = 0;
    for (const {language,from,to} of scriptBlocks(text)) {
        const index = declarations(language,text.slice(from,to));
        shift += text.slice(counted,from).split('\n').length-1;
        counted = from;
        for (const [key,line] of index) merged.set(key,merged.has(key) || line===null ? null : line+shift);
        for (const [key,name,trusted,start,end,container] of index.records) {
            merged.records.push([key,name+from,trusted,start+from,end+from,container]);
        }
        merged.partial ||= index.partial;
    }
    return merged;
}

// Python, Go, Java, Rust, C and C++. A tree without errors is used as it is. A tree with errors is a guess:
// Python is then refused as a whole, because its nesting is indentation. In the languages with braces a name
// is still taken when the damage is provably elsewhere, by the same rules as for JS above: the brackets of
// the file balance, the name sits at the bracket depth that the tree claims, there is no error from the start
// of the declaration to the end of its name, the previous declaration is not damaged at its own level unless
// a semicolon ends it, and the enclosing container passed the same test.
function treeDeclarations({parser,walk,tolerant},text) {
    const tree = parser.parse(text);
    const errors = [], depths = [], pending = [0], skews = [], containers = [];
    let open = 0, balanced = true, skew = 0;
    tree.iterate({enter(node) {
        const step = node.name.length!==1 ? 0 : '([{'.includes(node.name) ? 1 : ')]}'.includes(node.name) ? -1 : 0;
        if (node.type.isError) errors.push({from:node.from,to:node.to,depth:open});
        else if (step) {
            open += step;
            balanced &&= open>=0;
            pending[pending.length-1] += step;
            depths.push([node.from,open-step]);
        }
        pending.push(0);
    }, leave(node) {
        // A finished node that keeps a bracket open or closes a foreign one shifts the depth of what follows:
        // from here the tree and the tokens disagree by `skew` until another node gives the bracket back.
        const left = pending.pop();
        if (left) skews.push([node.to,skew += left]);
    }});
    if (errors.length && !tolerant) throw Error(t('symbols.syntax'));
    // The first entry of a sorted list of [offset, value] that lies at or after an offset.
    function after(list,offset) {
        let low = 0, high = list.length;
        while (low<high) {
            const middle = (low+high)>>1;
            if (list[middle][0]<offset) low = middle+1;
            else high = middle;
        }
        return low;
    }
    // Bracket depth at an offset, counted from tokens alone.
    const depthAt = offset => depths[after(depths,offset)]?.[1] ?? open;
    // The difference between that depth and the nesting of the tree for a node that starts at an offset.
    const skewAt = offset => skews[after(skews,offset+1)-1]?.[1] ?? 0;
    const damaged = (from,to) => errors.some(error=>error.from<=to && error.to>=from);
    function trusted(name,node) {
        if (!errors.length) return true;
        if (open || !balanced || skewAt(name.from) || damaged(node.from,name.to)) return false;
        let previous = node.prevSibling;
        while (previous?.name.endsWith('Comment')) previous = previous.prevSibling;
        const level = depthAt(node.from);
        if (previous && previous.lastChild?.name!==';' && errors.some(({from,to,depth})=>
            depth===level && from>=previous.from && to<=previous.to && to>previous.from)) return false;
        const outer = containers.findLast(container=>container.from<=node.from && container.to>=node.to);
        return !outer || outer.trusted;
    }
    const records = [];
    walk(tree.topNode,(prefix,name,node,container)=>{
        if (!name) return;
        const sound = trusted(name,node);
        if (container) containers.push({from:node.from,to:node.to,trusted:sound});
        return record(records,prefix,text.slice(name.from,name.to),name.from,sound,node.from,node.to,container);
    },node=>text.slice(node.from,node.to),(from,to)=>!damaged(from,to));
    const index = toIndex(text,records);
    // Absence of a name proves nothing when the tree has errors.
    index.partial = errors.length>0;
    return index;
}

function indexFor(path,text) {
    const language = languageFor(path);
    return language==='vue' ? vueDeclarations(text) : language.walk ? treeDeclarations(language,text) : declarations(language,text);
}

// Every declaration that resolve() accepts for this version of a file, in source order.
// source is the text of the declaration: the same for both PHP parsers, with attributes and modifiers.
export function listDeclarations({path,text}) {
    if (typeof path!=='string' || typeof text!=='string') throw Error(t('symbols.listInput'));
    const index = indexFor(path,text);
    return index.records.filter(([key])=>index.get(key)).map(([key,,,start,end,container])=>(
        {symbol:key, line:index.get(key), source:text.slice(start,end), container}));
}

// A resolver belongs to one compilation. Either revision can change without changing the path.
export function createResolver() {
    const cache = new Map();
    return function resolve({path,text,symbol}) {
        if (typeof path!=='string' || typeof text!=='string' || typeof symbol!=='string' ||
            !symbol || symbol.length>maxSymbol) throw Error(t('symbols.resolveInput'));
        const language = languageFor(path);
        if (!cache.has(language)) cache.set(language,new Map());
        const versions = cache.get(language);
        if (!versions.has(text)) versions.set(text,indexFor(path,text));
        const index = versions.get(text);
        const name = language===phpLanguage ? symbol.replace(/^\\/,'') : symbol;
        let line = index.get(name);
        if (line===undefined) {
            // A PHP name may leave its namespace out when exactly one declaration of the file ends with it. A member
            // without its container is not accepted in any language: it could silently land on another declaration.
            const tails = [...index].filter(([known]) => known.endsWith('\\'+name));
            if (tails.length) line = tails.length===1 ? tails[0][1] : null;
        }
        if (index.partial && !line) throw Error(t('symbols.syntax'));
        if (line===null) throw Error(t('symbols.ambiguous'));
        if (!line) {
            // Say what the file does declare: the author sees the expected form of a name at once.
            const names = [...index].filter(([,at]) => at).map(([known]) => known);
            throw Error(t('symbols.notFound')+' '+(names.length ? t('symbols.available',{names:names.slice(0,12).join(', ')+
                (names.length>12 ? ', …' : '')}) : t('symbols.none')));
        }
        return line;
    };
}
