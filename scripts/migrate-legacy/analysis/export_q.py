import pickle,sys,json
D=pickle.load(open(sys.argv[1],'rb'))['data']['quotation_details']
json.dump([dict(zip(D['cols'],r)) for r in D['rows']], open(sys.argv[2],'w'))
