#!/usr/bin/env python
"""Extract elected Gram Panchayat teams from the UP Panchayat election workbook.

Writes Data/panchayat-teams.json keyed by the Hindi district / block / GP names
that appear in the workbook. The network build joins those names to the
English transliterated village/GP layer.
"""
import collections
import json
import re
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'Data' / 'Panchayat Data for Dashboard - Uttar Pradesh' / 'template_gram_panchayat.xlsx'
OUT = ROOT / 'Data' / 'panchayat-teams.json'

CELL_RE = re.compile(r'<c r="([A-Z]+)\d+"([^>]*)>(.*?)</c>', re.S)
V_RE = re.compile(r'<v>(.*?)</v>', re.S)
IS_RE = re.compile(r'<is>(.*?)</is>', re.S)
TAG_RE = re.compile(r'<[^>]+>')
NUM_GP_RE = re.compile(r'^\s*\d+\s*-\s*(.+)$')
DASH_GP_RE = re.compile(r'^\s*[^-]+\s*-\s*(.+)$')


def shared_strings(z):
    raw = z.read('xl/sharedStrings.xml').decode('utf-8')
    out = []
    for si in re.findall(r'<si>(.*?)</si>', raw, re.S):
        out.append(''.join(re.findall(r'<t[^>]*>(.*?)</t>', si, re.S)))
    return out


def cell_value(attrs, body, strings):
    m = V_RE.search(body)
    raw = m.group(1) if m else ''
    if 't="s"' in attrs:
        return strings[int(raw)] if raw else ''
    if 't="inlineStr"' in attrs:
        im = IS_RE.search(body)
        return TAG_RE.sub('', im.group(1)) if im else ''
    return raw


def decode_row(body, strings):
    d = {}
    for m in CELL_RE.finditer(body):
        d[m.group(1)] = cell_value(m.group(2), m.group(3), strings)
    return d


def gp_name(raw):
    text = raw.strip()
    m = NUM_GP_RE.match(text)
    if m:
        return m.group(1).strip()
    if ' - ' in text:
        return text.split(' - ', 1)[1].strip()
    m = DASH_GP_RE.match(text)
    if m:
        return m.group(1).strip()
    return text


def clean(value):
    return (value or '').strip()


def main():
    t0 = time.time()
    if not SRC.exists():
        sys.exit(f'Missing workbook: {SRC}')

    z = zipfile.ZipFile(SRC)
    strings = shared_strings(z)
    print(f'[election] {len(strings):,} shared strings in {time.time() - t0:.1f}s', flush=True)
    sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
    print(f'[election] sheet {len(sheet) / 1048576:.1f} MB in {time.time() - t0:.1f}s', flush=True)

    districts = {}
    block_counts = collections.Counter()
    gp_counts = collections.Counter()
    designations = collections.Counter()
    results = collections.Counter()
    member_results = collections.Counter()
    duplicate_gps = []
    duplicate_wards = []
    high_members = []
    orphan_members = 0
    rows = 0
    total_gps = 0
    cur = None
    cur_district = None
    cur_block = None

    def finish_gp():
        nonlocal cur
        if cur is None:
            return
        seen = set()
        members = []
        for m in cur['members']:
            ward = clean(m.get('D'))
            result = clean(m.get('M'))
            name = clean(m.get('H'))
            if result == 'पद रिक्त' or not name:
                continue
            if ward and ward in seen:
                if len(duplicate_wards) < 30:
                    duplicate_wards.append([cur['district'], cur['block'], cur['name'], ward])
                continue
            if ward:
                seen.add(ward)
            members.append([
                ward,
                name,
                clean(m.get('J')),
                clean(m.get('G')),
                clean(m.get('K')),
                result,
                clean(m.get('I')),
            ])
        p = cur['pradhan']
        cur['p'] = [
            clean(p.get('H')),
            clean(p.get('J')),
            clean(p.get('G')),
            clean(p.get('K')),
            clean(p.get('N')),
            clean(p.get('I')),
            clean(p.get('L')),
        ]
        cur['m'] = members
        del cur['members']
        del cur['pradhan']
        cur.pop('contested', None)
        cur.pop('other', None)
        if len(members) > 40 and len(high_members) < 30:
            high_members.append([cur['district'], cur['block'], cur['name'], len(members), cur['raw']])
        districts[cur['district']]['blocks'][cur['block']]['gps'].append(cur)
        cur = None

    for rowm in re.finditer(r'<row[^>]*>(.*?)</row>', sheet, re.S):
        rows += 1
        if rows == 1:
            continue
        d = decode_row(rowm.group(1), strings)
        e = clean(d.get('E'))
        if not e:
            continue
        B = clean(d.get('B'))
        C = clean(d.get('C'))
        D = clean(d.get('D'))
        designations[e] += 1
        results[clean(d.get('M'))] += 1
        if e == 'Member':
            member_results[clean(d.get('M'))] += 1

        if B and (cur_district != B or cur_block != C):
            finish_gp()
            cur_district, cur_block = B, C
            districts.setdefault(B, {'blocks': {}})
            districts[B]['blocks'].setdefault(C, {'gps': []})

        if e == 'Pradhan':
            finish_gp()
            name = gp_name(D)
            cur = {
                'district': B,
                'block': C,
                'name': name,
                'raw': D,
                'pradhan': d,
                'members': [],
            }
            if not name:
                # A Pradhan row without a GP label is still a GP, but it cannot
                # be matched later. Keep it so member rows stay grouped.
                cur['name'] = D or f'GP {total_gps + 1}'
            total_gps += 1
            gp_counts[(B, C)] += 1
            block_counts[(B, C)] += 1
        elif e.startswith('Pradhan'):
            if cur is not None:
                cur.setdefault('contested', []).append(d)
        elif e == 'Member':
            if cur is None:
                orphan_members += 1
                continue
            cur['members'].append(d)
        else:
            if cur is not None:
                cur.setdefault('other', []).append(d)
    finish_gp()

    # Report duplicate GP names inside one block; these are matched one-to-one
    # and are useful to know about when reviewing coverage.
    for dname, dval in districts.items():
        for bname, bval in dval['blocks'].items():
            seen = collections.Counter(g['name'] for g in bval['gps'])
            for name, count in seen.items():
                if count > 1 and len(duplicate_gps) < 30:
                    duplicate_gps.append([dname, bname, name, count])

    payload = {
        'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'source': SRC.name,
        'designations': designations,
        'results': results,
        'memberResults': member_results,
        'totals': {
            'rows': rows,
            'gps': total_gps,
            'districts': len(districts),
            'blocks': sum(len(d['blocks']) for d in districts.values()),
        },
        'districts': districts,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open('w', encoding='utf-8') as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(',', ':'))
    size = OUT.stat().st_size
    print(
        f'[election] {total_gps:,} GPs · {sum(len(d["blocks"]) for d in districts.values()):,} blocks · '
        f'{len(districts):,} districts · {size / 1048576:.1f} MB -> {OUT}'
    )
    print(f'[election] rows={rows:,} designations={dict(designations)} memberResults={dict(member_results)}')
    print(f'[election] orphan member rows={orphan_members}, duplicate GPs={len(duplicate_gps)}')
    if duplicate_gps:
        print(f'[election] duplicate GP samples: {duplicate_gps[:10]}')
    if duplicate_wards:
        print(f'[election] duplicate ward samples: {duplicate_wards[:10]}')
    if high_members:
        print(f'[election] GPs with >40 members: {high_members}')
    print(f'[election] done in {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
