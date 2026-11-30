# Legacy dump analysis

Run outside the repo (dump has personal data):

```
python3 -I parse_dump.py <dump.sql> /tmp/dump.pkl
python3 -I analyse.py /tmp/dump.pkl
python3 -I export_q.py /tmp/dump.pkl /tmp/q.json && php check_unserialize.php /tmp/q.json
```

Outputs counts only. Never commit the dump or its pickle/JSON.
