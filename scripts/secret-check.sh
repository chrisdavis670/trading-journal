#!/usr/bin/env bash
# Fails if anything that looks like a key, token or personal file is in the repo.
set -u
bad=0
pat='AIza[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}|[a-z]{20}\.supabase\.co|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
if git ls-files -z | xargs -0 grep -EIn "$pat" -- 2>/dev/null | grep -v 'package-lock.json'; then
  echo "SECRET CHECK FAILED: something above looks like a key."; bad=1
fi
if git ls-files | grep -Ei '(journal_entries|journal_settings|trading_journal_backup|candle_cache|\.env$|\.b64$)'; then
  echo "SECRET CHECK FAILED: a data or settings file is in the repo."; bad=1
fi
[ $bad -eq 0 ] && echo "Secret check passed."
exit $bad
