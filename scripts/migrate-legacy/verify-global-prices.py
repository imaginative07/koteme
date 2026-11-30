"""Read-only: compares every legacy global price value (userId = 1) with the imported PriceItem rows.
Run: python3 -I scripts/migrate-legacy/verify-global-prices.py   (needs local mariadb access to koteme_legacy + koteme_dev)
Whitespace (incl. \\r \\n \\t) at the ends is ignored, because the import trims it."""
import subprocess
def q(sql): return subprocess.run(['mariadb','-N','-e',sql],capture_output=True,text=True,check=True).stdout.strip()
WS = "regexp_replace(trim(cast(l.`{c}` as char)), '^[[:space:]]+|[[:space:]]+$', '')"
cols = {}
for line in q("select table_name,column_name from information_schema.columns where table_schema='koteme_legacy' and table_name in (select distinct `table` from koteme_dev.PriceItem) and column_name not in ('id','creasing_id','userId','uniqid') order by table_name, ordinal_position").splitlines():
    t, c = line.split('\t'); cols.setdefault(t, []).append(c)
tot = [0, 0, 0, 0]
for t, cs in sorted(cols.items()):
    idc = 'creasing_id' if t in ('creasing', 'half_cutting') else 'id'
    join = f"join koteme_dev.PriceItem p on p.`table`='{t}' and p.organizationId is null and json_contains(p.legacyIds, cast(l.{idc} as char))"
    n = int(q(f"select count(*) from koteme_legacy.`{t}` where userId=1"))
    miss = n - int(q(f"select count(*) from koteme_legacy.`{t}` l {join} where l.userId=1"))
    bad = sum(int(q(f"select count(*) from koteme_legacy.`{t}` l {join} where l.userId=1 and not ({WS.format(c=c)} <=> json_unquote(json_extract(p.data, '$.{c}')))")) for c in cs)
    tot = [tot[0] + n, tot[1] + n * len(cs), tot[2] + miss, tot[3] + bad]
    print(f"{t:22} rows {n:3}  missing {miss}  mismatched values {bad}")
print(f"\nTOTAL rows {tot[0]}, values compared {tot[1]}, missing rows {tot[2]}, mismatched values {tot[3]}")
