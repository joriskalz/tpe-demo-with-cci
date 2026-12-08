"""Apply or inspect a TPE access assignment using the signed-in Azure CLI identity."""
import argparse
import base64
import hashlib
import hmac
import json
import subprocess
from email.utils import formatdate
from urllib.request import Request, urlopen
from uuid import UUID

p = argparse.ArgumentParser()
p.add_argument("resource_id")
p.add_argument("tenant", type=UUID)
p.add_argument("object_id", type=UUID)
p.add_argument("--client", type=UUID, help="Softphone app ID for a user assignment")
p.add_argument("--check", action="store_true")
args = p.parse_args()
def az(*parts):
    return subprocess.check_output(["az", *parts, "-o", "tsv"], text=True).strip()
host = az("resource", "show", "--ids", args.resource_id, "--query", "properties.hostName")
key = az("rest", "-m", "post", "-u", "https://management.azure.com" + args.resource_id + "/listKeys?api-version=2023-04-01", "--query", "primaryKey")
path = f"/access/teamsExtension/tenants/{args.tenant}/assignments/{args.object_id}?api-version=2025-06-30"
payload = {"principalType": "user", "clientIds": [str(args.client)]} if args.client else {"principalType": "teamsResourceAccount"}
method = "GET" if args.check else "PUT"
data = b"" if args.check else json.dumps(payload).encode()
digest = base64.b64encode(hashlib.sha256(data).digest()).decode()
date = formatdate(usegmt=True)
signature = base64.b64encode(hmac.digest(base64.b64decode(key), f"{method}\n{path}\n{date};{host};{digest}".encode(), "sha256")).decode()
headers = {"x-ms-date":date,"x-ms-content-sha256":digest,"Content-Type":"application/json","Authorization":"HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature="+signature}
with urlopen(Request("https://"+host+path, data=None if args.check else data, method=method, headers=headers), timeout=30) as response:
    print(method, payload["principalType"], response.status)
