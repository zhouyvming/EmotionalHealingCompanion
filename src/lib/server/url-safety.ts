import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPrivateUrl } from "$lib/utils";

const formatAddressAsUrl = (address: string) =>
	address.includes(":") ? `http://[${address}]/` : `http://${address}/`;

export async function assertPublicHttpUrl(urlString: string): Promise<URL> {
	let url: URL;
	try {
		url = new URL(urlString);
	} catch {
		throw new Error("无效的 URL");
	}
	if (!["http:", "https:"].includes(url.protocol)) {
		throw new Error("仅支持 HTTP/HTTPS 地址");
	}
	if (isPrivateUrl(url.toString())) {
		throw new Error("不允许访问内网或本机地址");
	}
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (isIP(host) === 0) {
		const addresses = await lookup(host, { all: true, verbatim: true }).catch(() => []);
		if (addresses.length === 0) {
			throw new Error("无法解析目标域名");
		}
		if (addresses.some((entry) => isPrivateUrl(formatAddressAsUrl(entry.address)))) {
			throw new Error("不允许访问内网或本机地址");
		}
	}
	return url;
}
