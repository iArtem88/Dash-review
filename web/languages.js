// Syntax highlighting modules of the viewer. Plain data: the engine reads it to bundle only the modules
// that the files of one walkthrough need, and the viewer reads it to pick the module for a file.
// A module is [package, export, kind]. Kinds: 'support' is a function that returns an extension,
// 'language' is a ready language, 'stream' is a legacy stream parser (highlighting only, no syntax tree)
// whose package is a file of @codemirror/legacy-modes/mode.
export const modules = {
    php: ['@codemirror/lang-php', 'php', 'support'],
    javascript: ['@codemirror/lang-javascript', 'javascript', 'support'],
    html: ['@codemirror/lang-html', 'html', 'support'],
    python: ['@codemirror/lang-python', 'pythonLanguage', 'language'],
    go: ['@codemirror/lang-go', 'goLanguage', 'language'],
    java: ['@codemirror/lang-java', 'javaLanguage', 'language'],
    rust: ['@codemirror/lang-rust', 'rustLanguage', 'language'],
    cpp: ['@codemirror/lang-cpp', 'cppLanguage', 'language'],
    css: ['@codemirror/lang-css', 'cssLanguage', 'language'],
    sass: ['@codemirror/lang-sass', 'sass', 'support'],
    less: ['@codemirror/lang-less', 'lessLanguage', 'language'],
    json: ['@codemirror/lang-json', 'jsonLanguage', 'language'],
    yaml: ['@codemirror/lang-yaml', 'yamlLanguage', 'language'],
    markdown: ['@codemirror/lang-markdown', 'markdownLanguage', 'language'],
    sql: ['@codemirror/lang-sql', 'StandardSQL.language', 'language'],
    xml: ['@codemirror/lang-xml', 'xmlLanguage', 'language'],
    csharp: ['clike', 'csharp', 'stream'],
    kotlin: ['clike', 'kotlin', 'stream'],
    scala: ['clike', 'scala', 'stream'],
    dart: ['clike', 'dart', 'stream'],
    objectivec: ['clike', 'objectiveC', 'stream'],
    objectivecpp: ['clike', 'objectiveCpp', 'stream'],
    swift: ['swift', 'swift', 'stream'],
    ruby: ['ruby', 'ruby', 'stream'],
    shell: ['shell', 'shell', 'stream'],
    dockerfile: ['dockerfile', 'dockerFile', 'stream'],
    toml: ['toml', 'toml', 'stream'],
    lua: ['lua', 'lua', 'stream'],
    perl: ['perl', 'perl', 'stream'],
    powershell: ['powershell', 'powerShell', 'stream'],
    r: ['r', 'r', 'stream'],
    groovy: ['groovy', 'groovy', 'stream'],
    clojure: ['clojure', 'clojure', 'stream'],
    haskell: ['haskell', 'haskell', 'stream'],
    erlang: ['erlang', 'erlang', 'stream'],
    julia: ['julia', 'julia', 'stream'],
    ocaml: ['mllike', 'oCaml', 'stream'],
    fsharp: ['mllike', 'fSharp', 'stream'],
    properties: ['properties', 'properties', 'stream'],
    protobuf: ['protobuf', 'protobuf', 'stream'],
    cmake: ['cmake', 'cmake', 'stream'],
    nginx: ['nginx', 'nginx', 'stream'],
    diff: ['diff', 'diff', 'stream']
};

// Extension → module, with the options of the module where one module serves several file types.
const extensions = {};
const add = (id, list, options) => {
    for (const extension of list.split(' ')) extensions[extension] = {id, options};
};
add('php', 'php');
add('javascript', 'js mjs cjs', {});
add('javascript', 'jsx', {jsx: true});
add('javascript', 'ts mts cts', {typescript: true});
add('javascript', 'tsx', {typescript: true, jsx: true});
add('html', 'vue html htm');
add('python', 'py pyi pyw');
add('go', 'go');
add('java', 'java');
add('rust', 'rs');
add('cpp', 'c h cc cpp cxx hpp hh hxx ino');
add('css', 'css');
add('sass', 'scss', {});
add('sass', 'sass', {indented: true});
add('less', 'less');
add('json', 'json jsonc json5 webmanifest geojson');
add('yaml', 'yml yaml');
add('markdown', 'md markdown');
add('sql', 'sql');
add('xml', 'xml xsd xsl xslt svg wsdl plist xaml resx csproj vbproj fsproj props targets nuspec');
add('csharp', 'cs');
add('kotlin', 'kt kts');
add('scala', 'scala sc');
add('dart', 'dart');
add('objectivec', 'm');
add('objectivecpp', 'mm');
add('swift', 'swift');
add('ruby', 'rb rake gemspec');
add('shell', 'sh bash zsh ksh');
add('dockerfile', 'dockerfile');
add('toml', 'toml');
add('lua', 'lua');
add('perl', 'pl pm');
add('powershell', 'ps1 psm1 psd1');
add('r', 'r');
add('groovy', 'groovy gradle');
add('clojure', 'clj cljs cljc edn');
add('haskell', 'hs');
add('erlang', 'erl hrl');
add('julia', 'jl');
add('ocaml', 'ml mli');
add('fsharp', 'fs fsi fsx');
add('properties', 'properties ini cfg');
add('protobuf', 'proto');
add('cmake', 'cmake');
add('diff', 'diff patch');

// Well-known files that have no telling extension. Names are compared in lower case.
const names = {
    dockerfile: 'dockerfile', containerfile: 'dockerfile',
    gemfile: 'ruby', rakefile: 'ruby', podfile: 'ruby', vagrantfile: 'ruby', brewfile: 'ruby',
    jenkinsfile: 'groovy',
    'cmakelists.txt': 'cmake',
    'nginx.conf': 'nginx',
    'cargo.lock': 'toml', 'poetry.lock': 'toml', 'uv.lock': 'toml', pipfile: 'toml',
    'composer.lock': 'json', 'pipfile.lock': 'json', '.babelrc': 'json', '.prettierrc': 'json',
    '.clang-format': 'yaml', '.clang-tidy': 'yaml', 'pubspec.lock': 'yaml',
    '.bashrc': 'shell', '.bash_profile': 'shell', '.zshrc': 'shell', '.profile': 'shell',
    '.editorconfig': 'properties', '.gitconfig': 'properties', '.npmrc': 'properties'
};

// The module and its options for a path, or undefined: such a file is shown as plain text.
export function languageOf(path) {
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    if (Object.hasOwn(names, name)) return {id: names[name]};
    // Dockerfile.engine, Dockerfile.dev and the like.
    if (/^(?:dockerfile|containerfile)\./.test(name) && !name.endsWith('.dockerignore')) return {id: 'dockerfile'};
    const extension = name.slice(name.lastIndexOf('.') + 1);
    return name.includes('.') && Object.hasOwn(extensions, extension) ? extensions[extension] : undefined;
}

// The modules that the given paths need, in a stable order.
export function modulesFor(paths) {
    const ids = new Set(paths.map(path => languageOf(path)?.id).filter(Boolean));
    // A window into a Vue or HTML file can start inside <script>. The HTML module contains the grammar already.
    if (ids.has('html')) ids.add('javascript');
    return [...ids].sort();
}
