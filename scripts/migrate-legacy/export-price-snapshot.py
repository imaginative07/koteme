"""Writes tests/pricing/fixtures/legacy-prices.json: every legacy price/catalogue row (all owners) as
{table: [{id, userId, data}]}. Price data only — no names, emails or phones. Used by golden tests."""
import json, subprocess, sys
TABLES = ['sheet','size','product','printing','paper_gsm','special_paper','gsm_prices','sticker_sheets','offsetprices','offset_metpet','digital_printing','lamination_prices','coating_prices','specialeffect_prices','binding','binding_price','pasting','box_pasting','creasing','half_cutting','pouch','embossing','grinding','punching']
out = {}
for t in TABLES:
    raw = subprocess.run(['mariadb', '--batch', '-e', f"select * from koteme_legacy.`{t}` order by 1"], capture_output=True, check=True).stdout.decode('utf-8').rstrip('\n').split('\n')
    head = raw[0].split('\t'); rows = []
    for line in raw[1:]:
        vals = [None if v == 'NULL' else v.replace('\\r', '').replace('\\n', '').strip() for v in line.split('\t')]
        r = dict(zip(head, vals))
        rid = int(r.pop('id', None) or r.pop('creasing_id')); r.pop('creasing_id', None)
        uid = int(r.pop('userId')); r.pop('uniqid', None)
        rows.append({'id': rid, 'userId': uid, 'data': r})
    out[t] = rows
json.dump(out, open(sys.argv[1], 'w'), indent=0)
print({t: len(v) for t, v in out.items()})
