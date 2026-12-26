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
    """A refusal as a code with parameters. They hold fixed vocabulary and numbers only, never document text.

    The caller words the message in the language of its user."""

    def __init__(self, code, at=None, **params):
        self.code, self.at, self.params = code, at, params


def refuse(code):
    def handler(*_):
        raise Reject(code)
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
        raise Reject('declaration')


def clean(value):
    return value.strip() == value and not any(ch in value for ch in '\t\r\n')


def identity(attrs):
    """Pick the owner of a case: classname, else class, else the file name without its extension."""
    name = attrs.get('name', '')
    if not name or not clean(name):
        raise Reject('caseName')
    path = None
    for key in ('classname', 'class'):
        owner = attrs.get(key, '')
        if owner:
            break
    else:
        key, path = 'file', attrs.get('file', '')
        owner = path.replace('\\', '/').rsplit('/', 1)[-1].rsplit('.', 1)[0]
        if not owner:
            raise Reject('noFileName' if path else 'noOwner')
    if ':' in owner or not clean(owner):
        raise Reject('ownerChars', attribute=key)
    return {'owner': owner, 'name': name, 'file': path, 'feature': attrs.get('feature', '')}


def assign(cases):
    """Give every case one scope: owner::name, then feature, then the ordinal in document order."""
    named = {case['owner'] for case in cases if case['file'] is None}
    stems, groups = {}, {}
    for case in cases:
        owner, path = case['owner'], case['file']
        if path is not None and (owner in named or stems.setdefault(owner, path) != path):
            raise Reject('fileClash', case['at'])
        case['scope'] = owner + '::' + case['name']
        groups.setdefault(case['scope'], []).append(case)
    for group in groups.values():
        repeats = {}
        for case in group if len(group) > 1 else ():
            if case['feature']:
                if not clean(case['feature']):
                    raise Reject('feature', case['at'])
                case['scope'] += ' [' + case['feature'] + ']'
            repeats.setdefault(case['scope'], []).append(case)
        for same in repeats.values():
            for number, case in enumerate(same if len(same) > 1 else (), 1):
                case['scope'] += ' #' + str(number)
    seen = set()
    for case in cases:
        if len(case['scope']) > 300:
            raise Reject('scopeLong', case['at'], limit=300)
        if case['scope'] in seen:
            raise Reject('scopeClash', case['at'])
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
            raise Reject('elements', limit=25000)
        if len(self.stack) >= 32:
            raise Reject('depth', limit=32)
        parent = self.stack[-1]['tag'] if self.stack else None
        allowed = CHILDREN.get(parent, ())
        if tag not in allowed:
            # A tag outside the vocabulary is document text: it is reported as unknown, without its name.
            raise Reject('misplaced', element=tag if tag in KNOWN else None, parent=parent, allowed=sorted(allowed))
        node = {'tag': tag, 'at': position(self.parser)}
        if tag in ('testsuite', 'testsuites'):
            node['counts'] = dict.fromkeys(COUNTERS, 0)
            node['expected'] = {}
            for key in (*COUNTERS, *EXTRA):
                if key in attrs:
                    value = attrs[key]
                    if len(value) > 10 or not value.isascii() or not value.isdecimal():
                        raise Reject('counter', element=tag, attribute=key)
                    node['expected'][key] = int(value)
        elif tag == 'testcase':
            if len(self.cases) >= 5000:
                raise Reject('cases', limit=5000)
            for key in FOREIGN:
                if key in attrs:
                    raise Reject('foreign', attribute=key)
            status = attrs.get('status', 'run')
            if status not in STATUSES:
                raise Reject('status', allowed=list(STATUSES))
            node.update(identity(attrs), status=None if status == 'run' else status)
        elif tag in OUTCOMES:
            case = self.stack[-1]
            if 'marker' in case:
                raise Reject('outcomes', allowed=sorted(OUTCOMES))
            if case['status'] not in (None, OUTCOMES[tag]):
                raise Reject('conflict', status=case['status'], element=tag)
            case['marker'] = OUTCOMES[tag]
        self.stack.append(node)

    def text(self, data):
        if data.strip(' \t\r\n') and self.stack[-1]['tag'] not in TEXT:
            raise Reject('text', element=self.stack[-1]['tag'])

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
                    if key == 'disabled':
                        raise Reject('disabled', node['at'], element=tag)
                    # countExtra: `errors` was declared together with useless and warnings.
                    raise Reject('countExtra' if key == 'errors' and extra else 'count', node['at'],
                                 element=tag, attribute=key, declared=value, counted=counts[key])
            if self.stack:
                for k, value in counts.items():
                    self.stack[-1]['counts'][k] += value


def main():
    raw = sys.stdin.buffer.read(LIMIT + 1)
    if len(raw) > LIMIT or b'\0' in raw:
        raise Reject('size', (), limit=LIMIT >> 20) if len(raw) > LIMIT else Reject('nul', ())
    parser = expat.ParserCreate('UTF-8')
    report = Report(parser)
    parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
    entity = refuse('entity')
    for name, handler in {
        'StartDoctypeDeclHandler': refuse('doctype'),
        'EntityDeclHandler': entity, 'ExternalEntityRefHandler': entity, 'SkippedEntityHandler': entity,
        'ProcessingInstructionHandler': refuse('instruction'),
        'XmlDeclHandler': declaration,
        'StartElementHandler': report.start, 'EndElementHandler': report.end, 'CharacterDataHandler': report.text,
    }.items():
        setattr(parser, name, located(parser, handler))
    try:
        parser.Parse(raw, True)
    except expat.ExpatError as error:
        raise Reject('xml', (error.lineno, error.offset + 1), detail=expat.ErrorString(error.code))
    if not report.cases:
        raise Reject('empty', ())
    assign(report.cases)
    data = json.dumps([(case['scope'], case['outcome'], case['at'][0]) for case in report.cases],
                      ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(data) > LIMIT:
        raise Reject('output', (), limit=LIMIT >> 20)
    sys.stdout.buffer.write(data)


if __name__ == '__main__':
    try:
        main()
    except Reject as error:
        # One JSON object: the code, its parameters (limits in elements, characters or MiB) and, when known,
        # the line and column of the construct.
        refusal = {'code': error.code, **error.params}
        if error.at:
            refusal['line'], refusal['column'] = error.at
        sys.stdout.buffer.write(json.dumps(refusal, separators=(',', ':')).encode('ascii'))
        raise SystemExit(2)
