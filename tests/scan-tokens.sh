#!/bin/sh
# Fails if the files or any commit hold something shaped like a TMDB token (a JWT) or a 32-digit API key.
# Prints only where it is, because CI logs are public.
pattern='eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}|api_key=[0-9a-f]{32}|["'"'"'][0-9a-f]{32}["'"'"']'
found=$(git log --all -E -G "$pattern" --format='commit %h' --name-only; git grep -lIE --untracked "$pattern")
if [ -n "$found" ]; then echo "Possible token in:"; echo "$found"; exit 1; fi
echo "No tokens found in files or history."
