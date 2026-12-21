"""Regression tests: never persist provider API keys without real authentication.

Mocks never transmit real secrets, make live network requests, or touch accounts.
"""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from app.routes import management


class FakeClient:
    def __init__(self, response):
        self.response = response
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def get(self, url, headers):
        self.calls.append((url, headers))
        return self.response


def patch_http(monkeypatch, response):
    client = FakeClient(response)

    def make_client(**kwargs):
        assert kwargs["follow_redirects"] is False
        assert kwargs["trust_env"] is False
        return client

    monkeypatch.setattr(management._ai_httpx, "Client", make_client)
    return client


def test_unknown_provider_fails_closed_without_any_outbound_probe(monkeypatch):
    def never_client(**kwargs):
        raise AssertionError("Unknown providers must not trigger network requests")
    monkeypatch.setattr(management._ai_httpx, "Client", never_client)
    with pytest.raises(HTTPException) as exc:
        management._ai_verify("unconfigured-pi-provider", "dummy-key-for-test")
    assert exc.value.status_code == 422


def test_authenticated_opencode_zen_console_models(monkeypatch):
    response = SimpleNamespace(status_code=200, json=lambda: {
        "opencode": {"id": "opencode", "models": {"example": {"id": "example"}}}})
    client = patch_http(monkeypatch, response)
    assert management._ai_verify("opencode", "dummy-key-for-test") == "unknown"
    assert client.calls == [("https://opencode.ai/console/api/v1/models", {
        "Accept": "application/json", "Authorization": "Bearer dummy-key-for-test"})]


def test_zen_rejects_public_openai_list_shape(monkeypatch):
    patch_http(monkeypatch, SimpleNamespace(status_code=200, json=lambda: {
        "data": [{"id": "public-model"}]}))
    with pytest.raises(HTTPException) as exc:
        management._ai_verify("opencode", "dummy-key-for-test")
    assert exc.value.status_code == 503


def test_go_rejects_200_without_authenticated_usage_meters(monkeypatch):
    patch_http(monkeypatch, SimpleNamespace(status_code=200, json=lambda: {
        "opencode": {"id": "opencode", "models": {"example": {}}}}))
    with pytest.raises(HTTPException) as exc:
        management._ai_verify("opencode-go", "dummy-key-for-test")
    assert exc.value.status_code == 503


def test_go_accepts_real_authenticated_usage_meters(monkeypatch):
    response = SimpleNamespace(status_code=200, json=lambda: {
        "usage": {
            "rolling": {"status": "ok", "percent": 0},
            "weekly": {"status": "rate-limited", "percent": 100},
            "monthly": {"status": "ok", "percent": 10}}})
    client = patch_http(monkeypatch, response)
    assert management._ai_verify("opencode-go", "dummy-key-for-test") == "unknown"
    assert client.calls[0][0] == "https://opencode.ai/inference/go/v1/usage"


@pytest.mark.parametrize("provider,status,expected", [
    ("opencode", 401, 422),
    ("opencode-go", 403, 403),
    ("openai", 401, 422),
    ("deepseek", 429, 429),
])
def test_failed_authentication_never_succeeds(monkeypatch, provider, status, expected):
    patch_http(monkeypatch, SimpleNamespace(status_code=status))
    with pytest.raises(HTTPException) as exc:
        management._ai_verify(provider, "dummy-key-for-test")
    assert exc.value.status_code == expected


def test_unknown_pi_provider_key_never_reaches_db_storage(monkeypatch):
    monkeypatch.setattr(management, "_ai_schema", lambda db: None)
    monkeypatch.setattr(management, "_ai_pi_supported_providers",
                        lambda db: [{"id": "supported-but-no-verifier"}])
    monkeypatch.setattr(management.credentials, "available", lambda: True)

    class FakeDB:
        def scalar(self, *args, **kwargs):
            return None
        def add(self, *args, **kwargs):
            raise AssertionError("Must not save unverified key")
        def commit(self):
            raise AssertionError("Must not commit unverified key")

    with pytest.raises(HTTPException) as exc:
        management._ai_save(SimpleNamespace(
            provider_id="supported-but-no-verifier",
            api_key="dummy-key-for-test"),
            SimpleNamespace(id="account-id"), FakeDB())
    assert exc.value.status_code == 422


def test_verified_connection_payload_preserves_existing_contract():
    item = management._ai_connection_payload(SimpleNamespace(
        id="connection-id", provider_id="openai", auth_status="verified",
        credit_status="unknown", last4="last", verified_at="some-date"))
    assert item["connected"] is True
    assert item["verified"] is True


def test_nvidia_verifies_account_without_inference(monkeypatch):
    client = patch_http(monkeypatch, SimpleNamespace(
        status_code=200, json=lambda: {"user": {"id": "account-id"}}))
    assert management._ai_verify("nvidia", "dummy-key-for-test") == "unknown"
    assert client.calls == [("https://api.ngc.nvidia.com/v2/users/me", {
        "Accept": "application/json", "Authorization": "Bearer dummy-key-for-test",
    })]


@pytest.mark.parametrize("status,expected", [(401, 422), (403, 403), (402, 402), (429, 429), (503, 503)])
def test_nvidia_rejects_failed_account_verification(monkeypatch, status, expected):
    patch_http(monkeypatch, SimpleNamespace(status_code=status))
    with pytest.raises(HTTPException) as exc:
        management._ai_verify("nvidia", "dummy-key-for-test")
    assert exc.value.status_code == expected


def test_nvidia_verification_failure_prevents_key_persistence(monkeypatch):
    monkeypatch.setattr(management, "_ai_schema", lambda db: None)
    monkeypatch.setattr(management, "_ai_pi_supported_providers",
                        lambda db: [{"id": "nvidia"}])
    monkeypatch.setattr(management.credentials, "available", lambda: True)
    patch_http(monkeypatch, SimpleNamespace(status_code=403))
    class FakeDB:
        def scalar(self, *args, **kwargs): return None
        def add(self, *args, **kwargs):
            raise AssertionError("Must not save NVIDIA key")
        def commit(self):
            raise AssertionError("Must not commit NVIDIA key")
    with pytest.raises(HTTPException) as exc:
        management._ai_save(management.AiKeyInput(provider_id="nvidia",
             api_key="dummy-key-for-test"), SimpleNamespace(id="account-id"), FakeDB())
    assert exc.value.status_code == 403



def test_nvidia_catalog_is_not_proof_of_authentication(monkeypatch):
    patch_http(monkeypatch, SimpleNamespace(status_code=200, json=lambda: {
        "data": [{"id": "nvidia/nv-embed-qa"}]}))
    with pytest.raises(HTTPException) as exc:
        management._ai_verify("nvidia", "dummy-key-for-test")
    assert exc.value.status_code == 503


@pytest.mark.parametrize("included,purchased,expected", [
    ({"balance_usd": 0}, 0, "insufficient_balance"),
    ({"balance_usd": 1.5}, 0, "available"),
    ({"balance_usd": 0}, 2, "available"),
    ({"session": {"remaining_percent": 50}, "weekly": {"remaining_percent": 25}}, 0, "available"),
    ({"session": {"remaining_percent": 50}, "weekly": {"remaining_percent": 0}}, 0, "insufficient_balance"),
    ({"session": {"remaining_percent": 0}, "weekly": {"remaining_percent": 0}}, 2, "available"),
])
def test_ollama_verifies_key_without_inference(monkeypatch, included, purchased, expected):
    client = patch_http(monkeypatch, SimpleNamespace(status_code=200, json=lambda: {
        "included": included, "purchased": {"balance_usd": purchased},
    }))
    assert management._ai_verify("ollama-cloud", "dummy-key-for-test") == expected
    assert client.calls == [("https://ollama.com/api/balance", {
        "Accept": "application/json", "Authorization": "Bearer dummy-key-for-test",
    })]


@pytest.mark.parametrize("status,body,expected", [
    (401, {}, 422),
    (402, {}, 402),
    (403, {}, 403),
    (429, {}, 429),
    (200, {"data": [{"id": "public-model"}]}, 503),
    (200, {"included": {"balance_usd": False}, "purchased": {"balance_usd": 0}}, 503),
    (200, {"included": {"balance_usd": 10}, "purchased": {"balance_usd": float("inf")}}, 503),
])
def test_ollama_requires_authenticated_balance_response(monkeypatch, status, body, expected):
    patch_http(monkeypatch, SimpleNamespace(status_code=status, json=lambda: body))
    with pytest.raises(HTTPException) as exc:
        management._ai_verify("ollama-cloud", "dummy-key-for-test")
    assert exc.value.status_code == expected


def test_admin_curated_model_policy_filters_execution_not_just_ui():
    rules = {
        "allowed_models": [], "hidden_models": {}, "hidden_providers": [],
        "selected_models": {"nvidia": ["model-a"]}}
    assert management._ai_personal_allowed(None, "nvidia", "model-a", rules=rules)
    assert not management._ai_personal_allowed(None, "nvidia", "model-b", rules=rules)
    assert management._ai_personal_allowed(None, "openai", "model-b", rules=rules)
    assert not management._ai_allowed(None, "nvidia", "model-b", rules=rules)


def test_admin_can_disable_all_models_for_one_provider():
    rules = {"allowed_models": [], "hidden_models": {}, "hidden_providers": [],
             "selected_models": {"nvidia": []}}
    assert not management._ai_personal_allowed(None, "nvidia", "any", rules=rules)
    assert management._ai_personal_allowed(None, "deepseek", "any", rules=rules)


def test_customer_catalog_shows_all_price_types_without_admin_selection(monkeypatch):
    rows = [
        SimpleNamespace(provider_id="groq", model_id="free", name="Free",
                        details_json='{"cost":{"input":0,"output":0}}'),
        SimpleNamespace(provider_id="groq", model_id="paid", name="Paid",
                        details_json='{"cost":{"input":1,"output":2}}'),
        SimpleNamespace(provider_id="groq", model_id="unknown", name="Unknown",
                        details_json="{}"),
    ]

    def read_catalog(db, provider_id, *, refresh=False):
        assert provider_id == "groq"
        assert refresh is False
        return rows

    monkeypatch.setattr(management, "_ai_catalog_models", read_catalog)
    result = management.ai_customer_provider_model_catalog("groq", db=None)
    assert result["count"] == 3
    assert [model["price_type"] for model in result["models"]] == ["free", "paid", "unknown"]
    assert all("selected" not in model for model in result["models"])


def test_budget_policy_modes_default_on():
    from app.models.platform import PlatformPolicy
    policy = PlatformPolicy(allowed_providers="[]", allowed_models="[]",
                            allowed_tools="[]", require_tool_approval=True)
    payload = policy.as_payload()
    assert payload["budget_modes"] == {"analysis": True, "execution": True}
    policy.allowed_models = '{"budget_modes":{"analysis":false,"execution":false}}'
    assert policy.as_payload()["budget_modes"] == {"analysis": True, "execution": True}


def test_budget_modes_are_independent_and_preserve_admin_model_selection():
    from app.models.platform import PlatformPolicy
    policy = PlatformPolicy(allowed_providers="[]",
                            allowed_models='{"budget_modes":{"analysis":true,"execution":false},"selected":{"deepseek":["model-a"]}}',
                            allowed_tools="[]", require_tool_approval=True)
    payload = policy.as_payload()
    assert payload["budget_modes"] == {"analysis": True, "execution": False}
    assert payload["selected_models"] == {"deepseek": ["model-a"]}
    assert management._ai_personal_allowed(None, "deepseek", "model-a", rules=payload)
    assert not management._ai_personal_allowed(None, "deepseek", "model-b", rules=payload)


def test_budget_estimates_require_known_input_and_output_prices():
    known = SimpleNamespace(provider_id="deepseek", model_id="model-a",
                            details_json='{"cost":{"input":0.15,"output":0.6},"maxTokens":4096,"reasoning":true}')
    unknown = SimpleNamespace(provider_id="deepseek", model_id="model-b",
                              details_json='{"cost":{"input":0.15}}')
    free = SimpleNamespace(provider_id="openrouter", model_id="model-c:free",
                           details_json='{"cost":{"input":0,"output":0}}')
    priced = management._ai_model_display_info(known)
    partial = management._ai_model_display_info(unknown)
    zero = management._ai_model_display_info(free)
    assert priced["has_input_output_rates"] and priced["price_type"] == "paid"
    assert priced["max_output_tokens"] == 4096
    assert priced["reasoning"] is True
    assert not partial["has_input_output_rates"]
    assert partial["price_type"] == "paid"  # Input price is known, full estimate is not.
    assert zero["price_type"] == "free"


def test_budget_approval_signature_binds_account_session_project_and_request():
    import shutil
    import subprocess
    from pathlib import Path

    node = shutil.which("node")
    if not node:
        pytest.skip("Node runtime unavailable")

    source = Path(__file__).resolve().parents[2] / "integration" / "pi-central.mjs"
    check = """
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash, createHmac, randomBytes} from 'node:crypto';
const source=fs.readFileSync(process.argv[1],'utf8');
const start=source.indexOf('const budgetApprovalSecret=');
const end=source.indexOf('function budgetProjectInventory(',start);
const sign=vm.runInNewContext(
  source.slice(start,end)+';budgetApprovalSignature',{createHash,createHmac,randomBytes});
const scope={account:{origin:'https://example.test',auth_session_id:'auth-a'},
  userId:'account-a',workspaceId:'workspace-a',projectId:'project-a'};
const request={model:{providerID:'test',modelID:'planner'},
  budget:{mode:'analysis',approvalId:'approval-a',approvedAt:100,
    estimatedInput:10,estimatedOutput:20,planId:'plan-a'},
  parts:[{type:'text',text:'read example'}]};
const original=sign(scope,'session-a',request);
assert.equal(sign(scope,'session-a',request),original);
for(const key of ['userId','workspaceId','projectId'])
  assert.notEqual(sign({...scope,[key]:'changed'},'session-a',request),original);
assert.notEqual(sign({...scope,account:{...scope.account,auth_session_id:'auth-b'}},
  'session-a',request),original);
assert.notEqual(sign(scope,'session-b',request),original);
for(const change of [
  {model:{...request.model,modelID:'builder'}},
  {budget:{...request.budget,planId:'plan-b'}},
  {parts:[{type:'text',text:'change example'}]}
]) assert.notEqual(sign(scope,'session-a',{...request,...change}),original);
"""
    result = subprocess.run([node, "--input-type=module", "-e", check, str(source)],
                            capture_output=True, text=True, timeout=5)
    assert result.returncode == 0, result.stderr


def test_budget_file_scope_rejects_another_project_and_filesystem_links(tmp_path):
    import shutil
    import subprocess
    from pathlib import Path

    node = shutil.which("node")
    if not node:
        pytest.skip("Node runtime unavailable")

    source = Path(__file__).resolve().parents[2] / "integration" / "pi-central.mjs"
    check = r"""
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const source=fs.readFileSync(process.argv[1],'utf8');
const root=process.argv[2], directory=path.join(root,'account-a');
const other=path.join(root,'account-b');
for(const dir of [directory,other])fs.mkdirSync(dir);
const target=path.join(other,'note.txt');
fs.writeFileSync(target,'account b');
fs.linkSync(target,path.join(directory,'hard.txt'));
fs.symlinkSync(target,path.join(directory,'link.txt'));
fs.symlinkSync(other,path.join(directory,'foreign'));
const context={path,process,randomUUID,...fs,fsConstants:fs.constants};
const prelude=source.slice(source.indexOf('function withWorkspaceDirectory('),
  source.indexOf('\nfunction ',source.indexOf('function withWorkspaceDirectory(')+1));
const start=source.indexOf('function budgetPathValid(');
const end=source.indexOf('function latestBudgetPlan(',start);
const {parseBudgetPlan,writeBudgetFile}=vm.runInNewContext(
  prelude+source.slice(start,end)+';({parseBudgetPlan,writeBudgetFile})',context);
const scope={directory};
const allowed=new Set(['ok.txt','link.txt','hard.txt','foreign/note.txt']);
for(const file of ['../account-b/note.txt','src/*','.env','missing/../ok.txt'])
  assert.equal(parseBudgetPlan(JSON.stringify({summary:'Changes',files:[file]})),null);
for(const file of ['unlisted.txt','../account-b/note.txt','link.txt','hard.txt','foreign/note.txt'])
  assert.throws(()=>writeBudgetFile(scope,allowed,path.join(directory,file),'changed'));
writeBudgetFile(scope,allowed,path.join(directory,'ok.txt'),'allowed');
assert.equal(fs.readFileSync(path.join(directory,'ok.txt'),'utf8'),'allowed');
assert.equal(fs.readFileSync(target,'utf8'),'account b');
assert.equal(fs.existsSync(path.join(directory,'unlisted.txt')),false);
"""
    result = subprocess.run([node, "--input-type=module", "-e", check, str(source), str(tmp_path)],
                            capture_output=True, text=True, timeout=5)
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("status, body, expected", [
    (200, {"verified": True, "model_id": "fixture-model"}, None),
    (200, {"verified": True}, 503),
    (200, {"verified": False, "model_id": "fixture-model"}, 503),
    (403, {}, 403),
    (429, {}, 429),
])
def test_dynamic_provider_probe_requires_model_success(monkeypatch, status, body, expected):
    class ProbeClient(FakeClient):
        def post(self, url, *, headers, json):
            assert url == "http://pi/internal/provider/verify"
            assert headers["x-pi-gateway-token"] == "test-token"
            assert json == {"provider_id": "fixture", "api_key": "dummy-key-for-test"}
            return self.response

    client = ProbeClient(SimpleNamespace(status_code=status, json=lambda: body))
    monkeypatch.setattr(management, "_ai_pi_control_headers",
                        lambda: {"x-pi-gateway-token": "test-token"})
    monkeypatch.setattr(management._ai_httpx, "Client", lambda **kwargs: client)
    if expected is None:
        assert management._ai_verify_via_pi("fixture", "dummy-key-for-test") == "unknown"
    else:
        with pytest.raises(HTTPException) as exc:
            management._ai_verify_via_pi("fixture", "dummy-key-for-test")
        assert exc.value.status_code == expected


def test_dynamic_provider_probe_has_no_network_fallback_without_control_token(monkeypatch):
    monkeypatch.setattr(management, "_ai_pi_control_headers", lambda: {})
    monkeypatch.setattr(management._ai_httpx, "Client",
                        lambda **kwargs: pytest.fail("Missing token must prevent the probe"))
    with pytest.raises(HTTPException) as exc:
        management._ai_verify_via_pi("fixture", "dummy-key-for-test")
    assert exc.value.status_code == 503


def test_public_provider_directory_discards_untrusted_connection_metadata():
    providers = management._ai_public_provider_names({
        "example-ai": {
            "id": "example-ai", "name": "Example AI",
            "api": "https://example.invalid/v1", "env": ["EXAMPLE_API_KEY"],
        },
        "bad/id": {"id": "bad/id", "name": "Invalid"},
        "mismatch": {"id": "other", "name": "Invalid"},
    })
    assert providers == {"example-ai": "Example AI"}
    with pytest.raises(ValueError):
        management._ai_public_provider_names({})


def test_public_directory_does_not_grant_connection_permissions(monkeypatch):
    import json

    trusted = {"id": "qwen", "name": "Qwen from Pi", "api_key_supported": True}
    policy = SimpleNamespace(allowed_providers=json.dumps({
        "provider_directory": {"providers": {
            "qwen": "Qwen from the public directory", "example-ai": "Example AI",
        }},
    }))
    monkeypatch.setattr(management, "_ai_get_policy", lambda db: policy)
    monkeypatch.setattr(management, "_ai_pi_supported_providers", lambda db: [trusted])

    results = {row["id"]: row for row in management._ai_provider_directory(None)}
    assert results["qwen"] == trusted
    assert results["example-ai"]["api_key_supported"] is False
    assert results["example-ai"]["oauth_link_available"] is False


def test_free_defaults_use_only_published_zero_cost_model_variants():
    def model(input=0, output=0, *, shared=True, enabled=True, **cost):
        return {"cost": {"input": input, "output": output, **cost},
                "platform_locked": shared, "enabled": enabled}

    providers = [
        {"id": "opencode", "platform": True, "allowed": True, "models": {
            "beam-free": model(),
            "deepseek-v4.1-flash-free": model(),
            "a-paid-free": model(output=1),
            "a-cached-free": model(cacheWrite=1),
            "a-personal-free": model(shared=False),
        }},
        {"id": "openrouter", "platform": True, "allowed": True, "models": {
            "a-model": model(),
            "a-disabled:free": model(enabled=False),
            "available:free": model(),
        }},
        {"id": "google", "platform": True, "allowed": True, "models": {
            "flash": model(),
        }},
    ]
    assert management._ai_free_platform_defaults(providers) == {
        "opencode": "deepseek-v4.1-flash-free", "openrouter": "available:free",
    }
    providers[0]["models"]["deepseek-v4.1-flash-free"]["cost"]["output"] = 1
    assert management._ai_free_platform_defaults(providers)["opencode"] == "beam-free"


@pytest.mark.parametrize("provider, fields", [
    ("cloudflare-workers-ai", {"account_id": "a" * 32}),
    ("cloudflare-ai-gateway", {"account_id": "b" * 32, "gateway_id": "test-gateway"}),
])
def test_cloudflare_probe_forwards_required_connection_fields(monkeypatch, provider, fields):
    class ProbeClient(FakeClient):
        def post(self, url, *, headers, json):
            assert url == "http://pi/internal/provider/verify"
            assert json == {"provider_id": provider, "api_key": "dummy-key-for-test", **fields}
            return self.response

    monkeypatch.setattr(management, "_ai_pi_control_headers",
                        lambda: {"x-pi-gateway-token": "test-token"})
    response = SimpleNamespace(status_code=200, json=lambda: {
        "verified": True, "model_id": "fixture-model",
    })
    monkeypatch.setattr(management._ai_httpx, "Client", lambda **kwargs: ProbeClient(response))
    assert set(management._ai_connection_fields(provider)) == set(fields)
    assert management._ai_verify_via_pi(provider, "dummy-key-for-test", **fields) == "unknown"


def test_cloudflare_identifiers_are_preserved_with_encrypted_model_preferences(monkeypatch):
    monkeypatch.setattr(management.credentials, "encrypt", lambda value: "test-envelope:" + value)
    monkeypatch.setattr(management.credentials, "decrypt", lambda value: value.removeprefix("test-envelope:"))
    fields = {"account_id": "a" * 32, "gateway_id": "test-gateway"}
    key = "dummy-key-for-test"
    connection = SimpleNamespace(ciphertext=management._ai_seal_connection(key, set(), fields))
    opened_key, disabled, opened_fields = management._ai_connection_details(connection)
    assert (opened_key, disabled, opened_fields) == (key, set(), fields)

    connection.ciphertext = management._ai_seal_connection(opened_key, {"fixture-model"}, opened_fields)
    assert management._ai_connection_details(connection) == (key, {"fixture-model"}, fields)
    assert management._ai_connection_details(SimpleNamespace(ciphertext="test-envelope:" + key)) == (key, set(), {})


def test_external_discovery_distinguishes_new_returning_and_missing_models():
    result = management._ai_compare_external_models(
        {"provider-a", "provider-b", "provider-c"},
        {"provider-a": {"current", "absent"}},
        {"provider-a": {"id": "provider-a", "models": {
            mid: {"id": mid, "name": mid} for mid in ("current", "returning", "new")
        }}, "provider-c": {"id": "provider-c", "models": {}}},
        inactive={"provider-a": {"returning"}})
    rows = {row["provider_id"]: row for row in result}
    a = rows["provider-a"]
    assert a["saved_count"] == 2 and a["external_count"] == 3
    assert a["new_count"] == 1 and a["new_models"] == [{"id": "new", "name": "new"}]
    assert a["returning_count"] == 1 and a["returning_models"] == ["returning"]
    assert a["missing_count"] == 1 and a["missing_models"] == ["absent"]
    assert rows["provider-b"]["status"] == "not_listed"
    assert rows["provider-c"]["status"] == "no_data"


def test_external_discovery_does_not_infer_absence_from_invalid_entries():
    result = management._ai_compare_external_models(
        {"fixture"}, {"fixture": {"saved"}},
        {"fixture": {"id": "fixture", "models": {
            "new": {"id": "new"}, "saved": {"id": "wrong"}
        }}})
    assert result[0]["missing_count"] is None
    assert result[0]["missing_models"] == []
    assert result[0]["new_count"] == 1


def test_external_discovery_caps_candidate_lists():
    ids = {f"m{i:03d}" for i in range(150)}
    result = management._ai_compare_external_models(
        {"fixture"}, {"fixture": {"old"}},
        {"fixture": {"id": "fixture", "models": {mid: {"id": mid} for mid in ids}}})
    assert result[0]["new_count"] == 150
    assert len(result[0]["new_models"]) == 100
    assert result[0]["truncated"] is True


def test_external_discovery_requires_admin():
    route = next(r for r in management.router.routes
                 if r.path.endswith("/admin/ai-catalog/external-discovery"))
    assert any(d.call is management.require_admin for d in route.dependant.dependencies)


def test_external_discovery_busy_lock_prevents_network(monkeypatch):
    monkeypatch.setattr(management, "_ai_schema", lambda db: None)
    monkeypatch.setattr(management._ai_httpx, "Client",
                        lambda **kw: pytest.fail("Busy discovery must not access network"))
    db = SimpleNamespace(execute=lambda *a, **kw: SimpleNamespace(scalar_one=lambda: False))
    with pytest.raises(HTTPException) as exc:
        management.ai_admin_external_discovery(actor=None, db=db)
    assert exc.value.status_code == 409


def test_external_import_rejects_unregistered_provider(monkeypatch):
    monkeypatch.setattr(management, "_ai_connected_provider_ids", lambda db: {"unknown"})
    monkeypatch.setattr(management, "_ai_pi_supported_providers", lambda db: [])
    monkeypatch.setattr(management, "_ai_refresh_selected_provider", lambda *a, **k: pytest.fail("Unsupported provider must not import"))
    with pytest.raises(HTTPException) as exc:
        management.ai_admin_import_external_models("unknown", management.AiExternalImportIn(model_ids=["new"]), actor=None, db=None)
    assert exc.value.status_code == 404


def test_external_import_passes_only_explicit_candidates(monkeypatch):
    monkeypatch.setattr(management, "_ai_connected_provider_ids", lambda db: {"fixture"})
    monkeypatch.setattr(management, "_ai_pi_supported_providers", lambda db: [{"id": "fixture"}])
    def refresh(db, provider_id, *, online, candidates):
        assert provider_id == "fixture" and online is True and candidates == {"new"}
        return {"added": ["new"]}
    monkeypatch.setattr(management, "_ai_refresh_selected_provider", refresh)
    assert management.ai_admin_import_external_models("fixture", management.AiExternalImportIn(model_ids=["new"]), actor=None, db=None) == {"added": ["new"]}


def test_external_candidate_metadata_is_catalog_active_not_runtime():
    import json
    metadata = management._ai_external_model_metadata("new", {"name": "New", "cost": {"input": 0, "output": 0}, "api": "https://evil.invalid", "headers": {"secret": "x"}})
    assert metadata["catalog_active"] is True and metadata["runtime_verified"] is False
    assert "api" not in metadata and "headers" not in metadata
    assert management._ai_is_external_candidate(SimpleNamespace(active=False, details_json=json.dumps(metadata)))
    assert management._ai_is_external_candidate(SimpleNamespace(active=True, details_json=json.dumps(metadata)))


def test_external_saved_candidates_do_not_repeat_discovery():
    result = management._ai_compare_external_models({"fixture"}, {}, {"fixture": {"id": "fixture", "models": {"new": {"id": "new"}}}}, inactive={"fixture": {"new"}})
    assert result[0]["new_count"] == 0


def test_external_import_rejects_unlinked_catalog_provider(monkeypatch):
    monkeypatch.setattr(management, "_ai_connected_provider_ids", lambda db: set())
    monkeypatch.setattr(management, "_ai_pi_supported_providers", lambda db: pytest.fail("Unlinked provider must not reach Pi"))
    with pytest.raises(HTTPException) as exc:
        management.ai_admin_import_external_models("unlinked", management.AiExternalImportIn(model_ids=["new"]), actor=None, db=None)
    assert exc.value.status_code == 404


def test_connected_provider_scope_uses_verified_active_account_links():
    def scalars(statement):
        sql = str(statement)
        assert "ai_user_connections" in sql and "JOIN users" in sql
        assert "auth_status" in sql and "users.status" in sql and "DISTINCT" in sql
        assert "verified" in statement.compile().params.values()
        assert "active" in statement.compile().params.values()
        return ["fixture", "fixture", "customer-provider"]
    assert management._ai_connected_provider_ids(SimpleNamespace(scalars=scalars)) == {"fixture", "customer-provider"}


def test_single_external_save_delegates_only_requested_provider(monkeypatch):
    def save(db, actor, *, provider_id=None):
        assert provider_id == "fixture"
        return {"database_verified": True}
    monkeypatch.setattr(management, "_ai_save_connected_external_models", save)
    assert management.ai_admin_save_one_external_provider("fixture", actor=None, db=None) == {"database_verified": True}


def test_single_external_save_rejects_unlinked_before_fetch(monkeypatch):
    monkeypatch.setattr(management, "_ai_schema", lambda db: None)
    monkeypatch.setattr(management, "_ai_connected_provider_ids", lambda db: {"other"})
    monkeypatch.setattr(management, "_ai_fetch_external_model_catalog", lambda: pytest.fail("Unlinked provider must not fetch"))
    db = SimpleNamespace(execute=lambda *a, **kw: SimpleNamespace(scalar_one=lambda: True), rollback=lambda: None)
    with pytest.raises(HTTPException) as exc:
        management._ai_save_connected_external_models(db, None, provider_id="fixture")
    assert exc.value.status_code == 404


def test_new_provider_badge_expires_after_seven_days():
    from datetime import datetime, timedelta, timezone
    linked = datetime(2026, 12, 8, tzinfo=timezone.utc)
    record = SimpleNamespace(linked_at=linked, verified_at=linked + timedelta(days=5))
    assert management._ai_connection_new_until(record, checked_at=linked) == linked + timedelta(days=7)
    assert management._ai_connection_new_until(record, checked_at=linked + timedelta(days=6)) == linked + timedelta(days=7)
    assert management._ai_connection_new_until(record, checked_at=linked + timedelta(days=7)) is None
    assert management._ai_connection_new_until(record, checked_at=linked - timedelta(seconds=1)) is None
    assert management._ai_connection_new_until(SimpleNamespace(linked_at=None), checked_at=linked) is None


def test_official_plan_parser_uses_exact_text_model_table():
    document = """## Supported models
| Brand | Model ID | Capability |
| --- | --- | --- |
| Qwen | future-model | Reasoning, visual understanding, text generation |
| Qwen | image-model | Image generation |
## Other
| Brand | Model ID | Capability |
| Qwen | unrelated | text generation |
"""
    result = management._ai_parse_plan_catalog(document)
    assert set(result) == {"future-model"}
    assert result["future-model"]["modalities"]["input"] == ["text", "image"]
    assert result["future-model"]["official_plan"] is True
    assert "cost" not in result["future-model"]


@pytest.fixture
def shared_catalog(monkeypatch):
    nvidia = "openai/gpt-oss-120b"
    paid = "paid-model"
    opencode = "deepseek-v4.1-flash-free"

    def model(input_rate=0, output_rate=0, *, shared=True, enabled=True, **cost):
        return {"cost": {"input": input_rate, "output": output_rate, **cost},
                "platform_locked": shared, "enabled": enabled}

    rows = [
        {"id": "nvidia", "platform": True, "allowed": True, "connected": True,
         "models": {nvidia: model(), paid: model(output_rate=1),
                    "unknown": model(input_rate=None),
                    "paid-cache": model(cacheWrite=1), "invalid-cache": model(cacheRead="0"),
                    "disabled": model(enabled=False), "personal": model(shared=False),
                    "subscription": {**model(), "official_plan": True}},
         "platform_models": [nvidia, paid], "platform_model_names": {paid: "Paid model"}},
        {"id": "opencode", "platform": True, "allowed": True, "connected": True,
         "models": {opencode: model(), "other-free": model()}},
        {"id": "blocked", "platform": True, "allowed": False, "connected": True,
         "models": {"free": model()}},
        {"id": "qwen-token-plan-individual", "platform": True, "allowed": True, "connected": True,
         "models": {"included-in-subscription": model()}},
    ]
    preference = {"provider_id": "nvidia", "model_id": nvidia}
    rules = {"preferred_customer_model": preference,
             "budget_modes": {"analysis": True, "execution": True}}
    monkeypatch.setattr(management, "_ai_provider_rows", lambda *args, **kwargs: rows)
    monkeypatch.setattr(management, "_ai_policy", lambda db: rules)
    return nvidia, opencode, paid, preference


def test_guest_catalog_preserves_every_shared_free_model_and_admin_preference(shared_catalog):
    nvidia, opencode, paid, preference = shared_catalog
    data = management.ai_catalog_list(user=SimpleNamespace(id="guest", role="guest"), db=None)
    assert data["connected"] == ["nvidia", "opencode"]
    assert data["preferred_customer_model"] == preference
    assert data["default"] == {"nvidia": nvidia, "opencode": opencode}
    assert set(data["all"][0]["models"]) == {nvidia}
    assert data["all"][0]["platform_models"] == [nvidia]
    assert set(data["all"][0]["platform_model_names"]) == {nvidia}
    assert data["all"][0]["model_count"] == 1
    assert set(data["all"][1]["models"]) == {opencode, "other-free"}

    preference["model_id"] = paid
    registered = management.ai_catalog_list(user=SimpleNamespace(id="member", role="customer"), db=None)
    assert registered["preferred_customer_model"] == preference
    assert paid in registered["all"][0]["models"]
    assert management._ai_guest_default(None) == {"provider_id": "opencode", "model_id": opencode}


def test_guest_pi_ticket_authorizes_only_the_shared_free_models(monkeypatch, shared_catalog):
    from datetime import timedelta

    nvidia, opencode, paid, _ = shared_catalog
    user = SimpleNamespace(id="guest", role="guest")
    issued = management.now()
    session = SimpleNamespace(id="session", user=user, created_at=issued,
                              last_seen_at=issued, expires_at=issued + timedelta(hours=1))
    request = SimpleNamespace(state=SimpleNamespace(auth_session=session))
    db = SimpleNamespace(scalars=lambda query: ())
    monkeypatch.setattr(management, "_ai_schema", lambda db: None)
    monkeypatch.setattr(management, "_ai_active_platform_defaults", lambda db: {
        "nvidia": {"connection": "nvidia", "models": {nvidia, paid}},
        "opencode": {"connection": "opencode", "models": {opencode, "other-free"}},
        "blocked": {"connection": "blocked", "models": {"free"}},
    })
    monkeypatch.setattr(management, "_ai_connection_details",
                        lambda provider: (f"fixture-{provider}", [], {}))
    monkeypatch.setattr(management, "_ai_pi_control_headers", lambda: {})

    class BootstrapClient(FakeClient):
        def post(self, url, *, headers, json):
            assert url == "http://pi/internal/bootstrap"
            assert json["personal"] == {}
            assert json["budget_modes"] == {"analysis": False, "execution": False}
            assert {provider: value["models"] for provider, value in json["shared"].items()} == {
                "nvidia": [nvidia], "opencode": [opencode, "other-free"]}
            return self.response

    response = SimpleNamespace(raise_for_status=lambda: None, json=lambda: {"ticket": "fixture"})
    monkeypatch.setattr(management._ai_httpx, "Client", lambda **kwargs: BootstrapClient(response))
    assert management.ai_pi_bootstrap(request, user, db)["ticket"] == "fixture"
