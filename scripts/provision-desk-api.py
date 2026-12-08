"""Enable the single-tenant delegated AgentDesk.Access scope on the softphone registration."""
import subprocess
import os
import uuid
import requests

app = str(uuid.UUID(os.environ["SOFTPHONE_CLIENT_ID"]))
graph = 'https://graph.microsoft.com/v1.0'
token = subprocess.check_output(['az','account','get-access-token','--resource','https://graph.microsoft.com','--query','accessToken','-o','tsv'], text=True).strip()
session = requests.Session()
session.headers['Authorization'] = 'Bearer ' + token
url = f"{graph}/applications(appId='{app}')"
res = session.get(url)
res.raise_for_status()
registration = res.json()
api = registration['api']
scopes = api['oauth2PermissionScopes']
scope = next((s for s in scopes if s['value'] == 'AgentDesk.Access'), None)
if not scope:
    scope = dict(id=str(uuid.uuid4()), value='AgentDesk.Access', type='Admin', isEnabled=True,
                 adminConsentDisplayName='Access the TPE agent desk',
                 adminConsentDescription='Read handoff context and control calls assigned to the signed-in demo agent.')
    scopes.append(scope)
authorized = api['preAuthorizedApplications']
client = next((c for c in authorized if c['appId'] == app), None)
if not client:
    client = dict(appId=app, delegatedPermissionIds=[])
    authorized.append(client)
if scope['id'] not in client['delegatedPermissionIds']:
    client['delegatedPermissionIds'].append(scope['id'])
patch = dict(identifierUris=sorted(set(registration['identifierUris'] + ['api://'+app])),
             api=dict(oauth2PermissionScopes=scopes, preAuthorizedApplications=authorized, requestedAccessTokenVersion=2))
first = session.patch(url,json=dict(identifierUris=patch['identifierUris'],api=dict(oauth2PermissionScopes=scopes,requestedAccessTokenVersion=2)))
first.raise_for_status()
res = session.patch(url,json=patch)
if not res.ok: print(res.json()["error"]["message"])
res.raise_for_status()
print('Enabled delegated desk access for the softphone.')
