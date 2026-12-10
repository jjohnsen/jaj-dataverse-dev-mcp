import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AzureCliCredential } from "@azure/identity";
import { dataverseRequest } from "../src/dataverse.js";

const testUrl = "https://example.crm.dynamics.com";

function useReadOnlyEnvironment(context: TestContext) {
	const directory = mkdtempSync(join(tmpdir(), "dataverse-test-"));
	const configPath = join(directory, "environments.json");
	const previousConfigPath = process.env.DATAVERSE_ENVIRONMENTS_PATH;

	context.after(() => {
		if (previousConfigPath === undefined) {
			delete process.env.DATAVERSE_ENVIRONMENTS_PATH;
		} else {
			process.env.DATAVERSE_ENVIRONMENTS_PATH = previousConfigPath;
		}
		rmSync(directory, { recursive: true, force: true });
	});

	writeFileSync(
		configPath,
		JSON.stringify({
			environments: { readonly: { url: testUrl, allowWrite: false } },
		}),
	);
	process.env.DATAVERSE_ENVIRONMENTS_PATH = configPath;
}

test("read-only Dataverse requests can POST the two file download actions", async (context) => {
	useReadOnlyEnvironment(context);
	context.mock.method(AzureCliCredential.prototype, "getToken", async () => ({
		token: "test-access-token",
		expiresOnTimestamp: Date.now() + 60_000,
	}));

	const bytes = Buffer.from([0x89, 0x00, 0xff]);
	const metadata = {
		FileName: "example.bin",
		FileSizeInBytes: bytes.length,
		FileContinuationToken: "test-download-token",
		IsChunkingSupported: false,
	};
	const requests = [
		{
			path: "InitializeFileBlocksDownload",
			body: {
				Target: {
					"@odata.type": "Microsoft.Dynamics.CRM.account",
					accountid: "b064c7c2-e962-4159-9890-14dd8f563db1",
				},
				FileAttributeName: "sample_filecolumn",
			},
			response: metadata,
		},
		{
			path: "DownloadBlock",
			contentType: "application/json;IEEE754Compatible=true",
			body: {
				Offset: "0",
				BlockLength: String(metadata.FileSizeInBytes),
				FileContinuationToken: metadata.FileContinuationToken,
			},
			response: { Data: bytes.toString("base64") },
		},
	];

	for (const { path, body, contentType, response } of requests) {
		const fetchMock = context.mock.method(
			globalThis,
			"fetch",
			async (url: URL, options: RequestInit) => {
				assert.equal(url.href, `${testUrl}/api/data/v9.2/${path}`);
				assert.equal(options.method, "POST");
				assert.equal(options.redirect, "error");
				assert.equal(
					new Headers(options.headers).get("content-type"),
					contentType ?? "application/json",
				);
				assert.ok(typeof options.body === "string");
				assert.deepEqual(JSON.parse(options.body), body);
				return Response.json(response);
			},
		);
		const result = await dataverseRequest({ environment: "readonly", method: "POST", path, body, contentType });
		assert.equal(result.status, 200);
		assert.deepEqual(result.body, response);
		assert.equal(fetchMock.mock.callCount(), 1);
		fetchMock.mock.restore();
	}
});

test("read-only Dataverse requests reject other writes before authentication or fetch", async (context) => {
	useReadOnlyEnvironment(context);
	const getToken = context.mock.method(AzureCliCredential.prototype, "getToken");
	const fetchMock = context.mock.method(globalThis, "fetch");

	for (const [method, path] of [
		["POST", "accounts"],
		["POST", "$batch"],
		["POST", "UploadBlock"],
		["POST", "DownloadBlock/extra"],
		["POST", "accounts/DownloadBlock"],
		["POST", "DownloadBlock?"],
		["POST", "DownloadBlock?$select=Data"],
		["POST", "InitializeFileBlocksDownload#"],
		["POST", "InitializeFileBlocksDownload#fragment"],
		["PATCH", "DownloadBlock"],
		["DELETE", "InitializeFileBlocksDownload"],
	] as const) {
		await assert.rejects(
			dataverseRequest({ environment: "readonly", method, path }),
			/Write operations are disabled/,
		);
	}
	assert.equal(getToken.mock.callCount(), 0);
	assert.equal(fetchMock.mock.callCount(), 0);
});
