import pickle, sys, re, collections as C
D=pickle.load(open(sys.argv[1],'rb')); S=D['schemas']; data=D['data']
def rows(t):
    d=data.get(t); 
    return [dict(zip(d['cols'],r)) for r in d['rows']] if d else []
users=rows('users'); uids={u['id'] for u in users}
print('users cols:', [c for c,_ in S['users']])
print('pwd formats:', C.Counter(('md5' if re.fullmatch(r'[0-9a-f]{32}',u['password'] or '') else 'bcrypt' if (u['password'] or '').startswith('$2') else 'empty' if not u['password'] else 'other') for u in users))
print('user status:', C.Counter(u.get('status') for u in users), 'trial:', C.Counter(u.get('trial') for u in users))
dupe_email=[k for k,v in C.Counter((u['email'] or '').strip().lower() for u in users).items() if v>1]
dupe_mob=[k for k,v in C.Counter((u['mobile'] or '').strip() for u in users).items() if v>1]
print('dup emails:',len(dupe_email),'dup mobiles:',len(dupe_mob),'empty email:',sum(1 for u in users if not (u['email'] or '').strip()))
print('missing company_name:', sum(1 for u in users if not (u.get('company_name') or '').strip()))
price=[t for t in S if any(c=='userId' for c,_ in S[t])]
print('\nPRICE TABLES (global=userId1 / overrides / owners / orphan owners)')
for t in price:
    r=rows(t); g=sum(1 for x in r if x['userId']=='1'); o=[x['userId'] for x in r if x['userId']!='1']
    print(f"  {t}: total {len(r)} global {g} override {len(o)} units {len(set(o))} orphan {len(set(o)-uids)} other_userIds {sorted(set(o))[:8]}")
for t,k in [('customers','added_by'),('staff','added_by'),('quotation_details','user_id'),('transaction_table','user_id'),('terms_conditions','added_by')]:
    r=rows(t); o=[x[k] for x in r]
    print(f"{t}: {len(r)} rows, {len(set(o))} owners, orphans {len(set(o)-uids)} ({sum(1 for x in o if x not in uids)} rows)")
print('\ncustomers cols:', [c for c,_ in S['customers']])
print('customer work_status:', C.Counter(x.get('work_status') for x in rows('customers')).most_common(8))
print('customer delete_status:', C.Counter(x.get('delete_status') for x in rows('customers')))
print('staff pwd:', C.Counter(('md5' if re.fullmatch(r'[0-9a-f]{32}',x['password'] or '') else 'plain/other') for x in rows('staff')))
print('admin pwd:', C.Counter(('md5' if re.fullmatch(r'[0-9a-f]{32}',x['password'] or '') else 'plain/other') for x in rows('admin')), 'roles', [x['role'] for x in rows('admin')])
print('role names:', [x['name'] for x in rows('role')])
print('\nplans:', [(x['id'],x['name'],x['rupees'],x['period']) for x in rows('quotation_plan')])
print('coupons:', [(x['plan_id'],x['discount'],x['from_date'][:10],x['to_date'][:10]) for x in rows('coupon')])
tt=rows('transaction_table'); print('txn status:',C.Counter(x['status'] for x in tt),'plans:',C.Counter(x['plan_id'] for x in tt),'latest:',max((x['subscribed_on'] or '') for x in tt))
q=rows('quotation_details'); print('\nquotation cols:', [c for c,_ in S['quotation_details']])
fmt=C.Counter(('php-serialized' if re.match(r'a:\d+:\{',x['main_quotation'] or '') else 'json' if (x['main_quotation'] or '').startswith(('{','[')) else 'empty' if not x['main_quotation'] else 'other') for x in q)
print('main_quotation format:',fmt, 'status:',C.Counter(x['status'] for x in q), 'date range:', min(x['created_on'] for x in q), max(x['created_on'] for x in q))
print('active owners by quotations:', len(set(x['user_id'] for x in q)))
