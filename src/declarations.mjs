// Declarations of the languages whose CodeMirror grammar gives a complete syntax tree.
// A walker gets the root of the tree, add(prefix, name node, declaration node, container), textOf(node) and
// clean(from, to), which tells that no syntax error touches a range. add returns the key that members of a
// container use as their prefix, or undefined for an unusable name. The caller decides whether a name from a
// tree with errors can be trusted. A walker checks only the headers that it reads without declaring them.
// Keys follow the rule of docs/symbols.md: Container::member, nested containers repeat the separator.
import {pythonLanguage} from '@codemirror/lang-python';
import {goLanguage} from '@codemirror/lang-go';
import {javaLanguage} from '@codemirror/lang-java';
import {rustLanguage} from '@codemirror/lang-rust';
import {cppLanguage} from '@codemirror/lang-cpp';

function children(node, visit) {
    for (let child=node?.firstChild; child; child=child.nextSibling) visit(child);
}

// Functions, classes and methods. Definitions under a top-level or class-level `if` and `try` count too:
// two branches that define one name make it ambiguous.
function python(top, add) {
    (function body(node, prefix) {
        children(node, child=>{
            // The decorators belong to the declaration, the name is on the line of def or class.
            const item = child.name==='DecoratedStatement' ? child.lastChild : child;
            if (item.name==='FunctionDefinition') add(prefix, item.getChild('VariableName'), child, false);
            else if (item.name==='ClassDefinition') {
                const key = add(prefix, item.getChild('VariableName'), child, true);
                if (key) body(item.getChild('Body'), key+'::');
            } else if (item.name==='IfStatement' || item.name==='TryStatement') {
                children(item, part=>part.name==='Body' && body(part, prefix));
            }
        });
    })(top, '');
}

// Functions, types, methods under their receiver type and the methods that an interface lists.
function go(top, add, textOf) {
    // *T, T[K] and *T[K] are methods of T.
    function receiver(node) {
        while (node && node.name!=='TypeName') {
            node = node.name==='PointerType' || node.name==='ParameterizedType'
                ? node.getChild('TypeName') ?? node.getChild('ParameterizedType') : null;
        }
        return node;
    }
    function type(spec, statement) {
        const key = add('', spec.getChild('DefName'), statement, true);
        const methods = spec.getChild('InterfaceType')?.getChild('InterfaceBody');
        if (key) children(methods, method=>method.name==='MethodElem' &&
            add(key+'::', method.getChild('FieldName'), method, false));
    }
    children(top, node=>{
        if (node.name==='FunctionDecl') add('', node.getChild('DefName'), node, false);
        else if (node.name==='MethodDecl') {
            const owner = receiver(node.getChild('Parameters')?.getChild('Parameter')?.lastChild);
            if (owner) add(textOf(owner)+'::', node.getChild('FieldName'), node, false);
        } else if (node.name==='TypeDecl') {
            // type ( A …; B … ) declares several types in one statement.
            const list = node.getChild('SpecList');
            children(list ?? node, spec=>spec.name==='TypeSpec' && type(spec, list ? spec : node));
        }
    });
}

// Classes, interfaces, enums, records and annotation types at any nesting, their methods and constructors.
// A constructor has the name of its class. The package is not part of the key.
function java(top, add) {
    const types = {ClassDeclaration:'ClassBody', InterfaceDeclaration:'InterfaceBody', EnumDeclaration:'EnumBody',
        RecordDeclaration:'RecordBody', AnnotationTypeDeclaration:'AnnotationTypeBody'};
    const callables = new Set(['MethodDeclaration','ConstructorDeclaration','CompactConstructorDeclaration',
        'AnnotationTypeElementDeclaration']);
    (function members(node, prefix) {
        children(node, child=>{
            const name = child.getChild('Definition') ?? child.getChild('Identifier');
            if (callables.has(child.name)) add(prefix, name, child, false);
            else if (Object.hasOwn(types, child.name)) {
                const key = add(prefix, name, child, true);
                if (key) members(child.getChild(types[child.name]), key+'::');
            // The members of an enum follow its constants.
            } else if (child.name==='EnumBodyDeclarations') members(child, prefix);
        });
    })(top, '');
}

// Functions, structs, enums, unions, traits with their methods, type aliases, inline modules, and the
// functions of impl blocks under the implementing type: both `impl T` and `impl Trait for T` give T::name.
function rust(top, add, textOf, clean) {
    const types = new Set(['StructItem','EnumItem','UnionItem','TypeItem']);
    // Foo, Foo<T> and path::Foo implement Foo. References, tuples, slices and dyn types have no usable name.
    function implementer(node) {
        if (node?.name==='GenericType') node = node.getChild('TypeIdentifier') ?? node.getChild('ScopedTypeIdentifier');
        if (node?.name==='ScopedTypeIdentifier') node = node.getChild('TypeIdentifier');
        return node?.name==='TypeIdentifier' ? node : null;
    }
    // #[…] attributes wrap the item that they precede and belong to its declaration.
    const bare = node => node.name==='AttributeItem' ? node.lastChild : node;
    const functions = (list, prefix) => children(list, item=>bare(item).name==='FunctionItem' &&
        add(prefix, bare(item).getChild('BoundIdentifier'), item, false));
    (function items(node, prefix) {
        children(node, whole=>{
            const child = bare(whole);
            if (child.name==='FunctionItem') add(prefix, child.getChild('BoundIdentifier'), whole, false);
            else if (types.has(child.name)) add(prefix, child.getChild('TypeIdentifier'), whole, child.name!=='TypeItem');
            else if (child.name==='TraitItem') {
                const key = add(prefix, child.getChild('TypeIdentifier'), whole, true);
                if (key) functions(child.getChild('DeclarationList'), key+'::');
            } else if (child.name==='ModItem') {
                const key = add(prefix, child.getChild('BoundIdentifier'), whole, true);
                if (key) items(child.getChild('DeclarationList'), key+'::');
            } else if (child.name==='ImplItem') {
                const list = child.getChild('DeclarationList');
                // The implementing type is the last one before the body: after `for` when a trait is named.
                let target = list?.prevSibling;
                while (target && (target.name==='WhereClause' || target.name.endsWith('Comment'))) target = target.prevSibling;
                const owner = implementer(target);
                if (owner && clean(child.from, list.from)) functions(list, prefix+textOf(owner)+'::');
            }
        });
    })(top, '');
}

// Function definitions (with a body), named classes, structs, unions and enums with a body, and methods
// defined inside a class or as Class::method outside it. Namespaces are not part of the key.
// Prototypes, destructors, operators and anything produced by a macro are left to `line`.
function cpp(top, add, textOf) {
    const types = new Set(['ClassSpecifier','StructSpecifier','UnionSpecifier','EnumSpecifier']);
    const wrappers = new Set(['PointerDeclarator','ReferenceDeclarator','ParenthesizedDeclarator']);
    function definition(node, prefix, statement) {
        let declarator = node.firstChild;
        while (declarator && declarator.name!=='FunctionDeclarator') {
            declarator = wrappers.has(declarator.name) ? declarator.firstChild : declarator.nextSibling;
        }
        let name = declarator?.firstChild;
        // void Order::cancel() {} defines the method of Order. Of a longer path the last qualifier is kept.
        if (name?.name==='ScopedIdentifier') {
            let owner = name.firstChild;
            if (owner.name==='ScopedNamespaceIdentifier') owner = owner.lastChild;
            // template<…> void List<T>::push() {} defines the method of List.
            if (owner.name==='TemplateType') owner = owner.getChild('TypeIdentifier');
            if (owner?.name!=='NamespaceIdentifier' && owner?.name!=='TypeIdentifier') return;
            prefix += textOf(owner)+'::';
            name = name.lastChild;
        }
        if (name?.name==='Identifier' || name?.name==='FieldIdentifier') add(prefix, name, statement, false);
    }
    (function scope(node, prefix, statement) {
        children(node, child=>{
            const whole = statement ?? child;
            if (child.name==='FunctionDefinition') definition(child, prefix, whole);
            else if (types.has(child.name)) {
                const body = child.getChild('FieldDeclarationList') ?? child.getChild('EnumeratorList');
                const key = body && add(prefix, child.getChild('TypeIdentifier'), whole, true);
                if (key && body.name==='FieldDeclarationList') scope(body, key+'::');
            // template<…> and a declaration such as `struct S {…} s;` wrap what they declare.
            } else if (child.name==='TemplateDeclaration' || child.name==='Declaration') scope(child, prefix, whole);
            else if (child.name==='NamespaceDefinition' || child.name==='LinkageSpecification') {
                scope(child.getChild('CompoundStatement') ?? child.getChild('DeclarationList') ?? child, prefix);
            }
        });
    })(top, '');
}

export const treeLanguages = {
    python: {parser:pythonLanguage.parser, walk:python},
    go: {parser:goLanguage.parser, walk:go, tolerant:true},
    java: {parser:javaLanguage.parser, walk:java, tolerant:true},
    rust: {parser:rustLanguage.parser, walk:rust, tolerant:true},
    cpp: {parser:cppLanguage.parser, walk:cpp, tolerant:true}
};
