import re, sys, json, pickle
src = open(sys.argv[1], encoding='utf-8', errors='replace').read()
schemas = {}
for m in re.finditer(r"CREATE TABLE `(\w+)` \((.*?)\n\) ENGINE", src, re.S):
    cols = []
    for line in m.group(2).split('\n'):
        c = re.match(r"\s*`(\w+)` ([^,]+)", line)
        if c: cols.append((c.group(1), c.group(2).strip()))
    schemas[m.group(1)] = cols
def parse_values(s, i):
    rows=[]; n=len(s)
    while i<n:
        while s[i] in ' \n\r\t,': i+=1
        if s[i]==';': return rows, i+1
        assert s[i]=='(', s[i:i+50]
        i+=1; row=[]
        while True:
            while s[i] in ' \n': i+=1
            if s[i]=="'":
                i+=1; buf=[]
                while True:
                    ch=s[i]
                    if ch=='\\': buf.append({'n':'\n','r':'\r','t':'\t','0':'\0'}.get(s[i+1], s[i+1])); i+=2; continue
                    if ch=="'":
                        if s[i+1]=="'": buf.append("'"); i+=2; continue
                        i+=1; break
                    buf.append(ch); i+=1
                row.append(''.join(buf))
            else:
                j=i
                while s[j] not in ',)': j+=1
                v=s[i:j].strip(); row.append(None if v=='NULL' else v); i=j
            while s[i] in ' \n': i+=1
            if s[i]==',': i+=1; continue
            if s[i]==')': i+=1; break
        rows.append(row)
    return rows, i
data={}
for m in re.finditer(r"INSERT INTO `(\w+)` \(([^)]*)\) VALUES", src):
    cols=[c.strip(' `') for c in m.group(2).split(',')]
    rows,_=parse_values(src, m.end())
    d=data.setdefault(m.group(1), {'cols':cols,'rows':[]}); d['rows']+=rows
pickle.dump({'schemas':schemas,'data':data}, open(sys.argv[2],'wb'))
for t in schemas:
    print(t, len(data.get(t,{'rows':[]})['rows']), '|', ', '.join(f"{c}:{ty.split()[0]}" for c,ty in schemas[t]))
