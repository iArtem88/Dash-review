"""Consume one bounded JUnit document. Emit only test identities and outcomes."""
import json
import sys
from xml.parsers import expat


LIMIT = 2 * 1024 * 1024
COUNTERS = ('tests', 'failures', 'errors', 'skipped', 'disabled')
# Kept apart from `errors` by some runners although the case itself carries an error-like child.
EXTRA = ('useless', 'warnings')
OUTCOMES = {'failure': 'failed', 'error': 'error', 'skipped': 'skipped', 'warning': 'error'}
COUNT_FOR = {'failed': 'failures', 'error': 'errors', 'skipped': 'skipped'}
STATUSES = ('run', 'passed', 'failed', 'error', 'skipped')
# Outcome attributes of other dialects. Ignoring them could turn a failure into a pass.
FOREIGN = ('result', 'outcome')
LOGS = {'system-out', 'system-err', 'properties'}
CHILDREN = {
    None: {'testsuite', 'testsuites'},
    'testsuites': {'testsuite'},
    'testsuite': {'testsuite', 'testcase', *LOGS},
    'testcase': {*OUTCOMES, *LOGS},
    'properties': {'property'},
}
KNOWN = set().union(*CHILDREN.values())
TEXT = {'property', 'system-out', 'system-err', *OUTCOMES}


class Reject(Exception):
    """A refusal worded with fixed vocabulary and numbers only, never with document text."""

    def __init__(self, message, at=None):
        self.message, self.at = message, at


def refuse(message):
    def handler(*_):
        raise Reject(message)
    return handler


def position(parser):
    return parser.CurrentLineNumber, parser.CurrentColumnNumber + 1


def located(parser, handler):
    """Stamp a refusal with the start of the construct that caused it."""
    def run(*args):
        try:
            handler(*args)
        except Reject as error:
            if error.at is None:
                error.at = position(parser)
            raise
    return run


def declaration(version, encoding, _):
    if version != '1.0' or (encoding and encoding.lower() != 'utf-8'):
        raise Reject('в объявлении XML нужны version="1.0" и кодировка UTF-8')


def clean(value):
    return value.strip() == value and not any(ch in value for ch in '\t\r\n')


def identity(attrs):
    """Pick the owner of a case: classname, else class, else the file name without its extension."""
    name = attrs.get('name', '')
    if not name or not clean(name):
        raise Reject('у testcase нужен непустой атрибут name без крайних пробелов, табуляций и переводов строк')
    path = None
    for key in ('classname', 'class'):
        owner = attrs.get(key, '')
        if owner:
            break
    else:
        key, path = 'file', attrs.get('file', '')
        owner = path.replace('\\', '/').rsplit('/', 1)[-1].rsplit('.', 1)[0]
        if not owner:
            raise Reject('у testcase нет атрибутов classname, class и file' if not path else
                         'у testcase нет атрибутов classname и class, а из file нельзя взять имя файла')
    if ':' in owner or not clean(owner):
        raise Reject('у testcase атрибут ' + key + ' не должен содержать двоеточие, крайние пробелы, табуляции и переводы строк')
    return {'owner': owner, 'name': name, 'file': path, 'feature': attrs.get('feature', '')}


def assign(cases):
    """Give every case one scope: owner::name, then feature, then the ordinal in document order."""
    named = {case['owner'] for case in cases if case['file'] is None}
    stems, groups = {}, {}
    for case in cases:
        owner, path = case['owner'], case['file']
        if path is not None and (owner in named or stems.setdefault(owner, path) != path):
            raise Reject('у testcase нет атрибутов classname и class, а имя из file совпадает с другим файлом или классом', case['at'])
        case['scope'] = owner + '::' + case['name']
        groups.setdefault(case['scope'], []).append(case)
    for group in groups.values():
        repeats = {}
        for case in group if len(group) > 1 else ():
            if case['feature']:
                if not clean(case['feature']):
                    raise Reject('у testcase атрибут feature нужен, чтобы различить тесты с одним name, и не должен содержать '
                                 'крайние пробелы, табуляции и переводы строк', case['at'])
                case['scope'] += ' [' + case['feature'] + ']'
            repeats.setdefault(case['scope'], []).append(case)
        for same in repeats.values():
            for number, case in enumerate(same if len(same) > 1 else (), 1):
                case['scope'] += ' #' + str(number)
    seen = set()
    for case in cases:
        if len(case['scope']) > 300:
            raise Reject('у testcase имя теста вместе с классом длиннее 300 знаков', case['at'])
        if case['scope'] in seen:
            raise Reject('у testcase имя после добавления feature и номера совпало с другим тестом', case['at'])
        seen.add(case['scope'])


class Report:
    def __init__(self, parser):
        self.parser = parser
        self.stack = []
        self.cases = []
        self.elements = 0

    def start(self, tag, attrs):
        self.elements += 1
        if self.elements > 25000:
            raise Reject('элементов больше 25 000')
        if len(self.stack) >= 32:
            raise Reject('вложенность элементов больше 32')
        parent = self.stack[-1]['tag'] if self.stack else None
        allowed = CHILDREN.get(parent, ())
        if tag not in allowed:
            raise Reject(('элемент ' + tag if tag in KNOWN else 'неизвестный элемент')
                         + (' внутри ' + parent if parent else ' в корне документа') + ' · '
                         + ('допустимы ' + ', '.join(sorted(allowed)) if allowed else 'вложенные элементы здесь не поддерживаются'))
        node = {'tag': tag, 'at': position(self.parser)}
        if tag in ('testsuite', 'testsuites'):
            node['counts'] = dict.fromkeys(COUNTERS, 0)
            node['expected'] = {}
            for key in (*COUNTERS, *EXTRA):
                if key in attrs:
                    value = attrs[key]
                    if len(value) > 10 or not value.isascii() or not value.isdecimal():
                        raise Reject('у ' + tag + ' атрибут ' + key + ' должен быть целым неотрицательным числом')
                    node['expected'][key] = int(value)
        elif tag == 'testcase':
            if len(self.cases) >= 5000:
                raise Reject('элементов testcase больше 5000')
            for key in FOREIGN:
                if key in attrs:
                    raise Reject('у testcase атрибут ' + key + ' не поддерживается · исход читается из status и дочерних элементов')
            status = attrs.get('status', 'run')
            if status not in STATUSES:
                raise Reject('у testcase атрибут status должен быть одним из ' + ', '.join(STATUSES))
            node.update(identity(attrs), status=None if status == 'run' else status)
        elif tag in OUTCOMES:
            case = self.stack[-1]
            if 'marker' in case:
                raise Reject('у testcase несколько исходов · допустим один элемент из ' + ', '.join(sorted(OUTCOMES)))
            if case['status'] not in (None, OUTCOMES[tag]):
                raise Reject('у testcase атрибут status="' + case['status'] + '" противоречит дочернему элементу ' + tag)
            case['marker'] = OUTCOMES[tag]
        self.stack.append(node)

    def text(self, data):
        if data.strip(' \t\r\n') and self.stack[-1]['tag'] not in TEXT:
            raise Reject('текст внутри ' + self.stack[-1]['tag'] + ' не поддерживается')

    def end(self, tag):
        node = self.stack.pop()
        if tag == 'testcase':
            node['outcome'] = outcome = node.get('marker') or node['status'] or 'passed'
            self.cases.append(node)
            counts = self.stack[-1]['counts']
            counts['tests'] += 1
            if outcome != 'passed':
                counts[COUNT_FOR[outcome]] += 1
        elif tag in ('testsuite', 'testsuites'):
            counts, expected = node['counts'], node['expected']
            extra = sum(expected.pop(key, 0) for key in EXTRA)
            if extra:
                expected['errors'] = expected.get('errors', 0) + extra
            for key, value in expected.items():
                if counts[key] != value:
                    raise Reject('у ' + tag + ' поддерживается только disabled="0"' if key == 'disabled' else
                                 'у ' + tag + ' атрибут ' + key + (' вместе с useless и warnings' if key == 'errors' and extra else '')
                                 + ' заявляет ' + str(value) + ', а по вложенным testcase получается ' + str(counts[key]), node['at'])
            if self.stack:
                for k, value in counts.items():
                    self.stack[-1]['counts'][k] += value


def main():
    raw = sys.stdin.buffer.read(LIMIT + 1)
    if len(raw) > LIMIT or b'\0' in raw:
        raise Reject('файл больше 2 МиБ' if len(raw) > LIMIT else 'в файле есть нулевой байт · нужен XML в UTF-8', ())
    parser = expat.ParserCreate('UTF-8')
    report = Report(parser)
    parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
    entity = refuse('сущности XML запрещены')
    for name, handler in {
        'StartDoctypeDeclHandler': refuse('объявление DOCTYPE запрещено'),
        'EntityDeclHandler': entity, 'ExternalEntityRefHandler': entity, 'SkippedEntityHandler': entity,
        'ProcessingInstructionHandler': refuse('инструкции обработки XML запрещены'),
        'XmlDeclHandler': declaration,
        'StartElementHandler': report.start, 'EndElementHandler': report.end, 'CharacterDataHandler': report.text,
    }.items():
        setattr(parser, name, located(parser, handler))
    try:
        parser.Parse(raw, True)
    except expat.ExpatError as error:
        raise Reject('некорректный XML (' + expat.ErrorString(error.code) + ')', (error.lineno, error.offset + 1))
    if not report.cases:
        raise Reject('в документе нет ни одного testcase', ())
    assign(report.cases)
    data = json.dumps([(case['scope'], case['outcome'], case['at'][0]) for case in report.cases],
                      ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(data) > LIMIT:
        raise Reject('результат импорта больше 2 МиБ', ())
    sys.stdout.buffer.write(data)


if __name__ == '__main__':
    try:
        main()
    except Reject as error:
        where = 'строка %d, позиция %d · ' % error.at if error.at else ''
        sys.stdout.buffer.write((where + error.message).encode('utf-8'))
        raise SystemExit(2)
