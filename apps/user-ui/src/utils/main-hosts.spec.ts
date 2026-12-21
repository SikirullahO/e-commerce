import { hostName, isMainHost, mainHosts } from "./main-hosts";

describe("main hosts", () => {
  it("include Ebuy's defaults and the main site's own host", () => {
    expect(mainHosts(undefined, "https://shop-online.example/")).toEqual(["localhost", "127.0.0.1", "ebuy.ng", "www.ebuy.ng", "shop-online.example"]);
    expect(mainHosts(" Ebuy.ng , staging.ebuy.ng ", "not a url")).toEqual(["ebuy.ng", "staging.ebuy.ng"]);
  });

  it("treat IP addresses as Ebuy's and anything else as a shop's domain", () => {
    const hosts = mainHosts(undefined, undefined);
    for (const host of ["ebuy.ng", "localhost", "10.0.0.4", "[::1]", ""]) expect(isMainHost(host, hosts)).toBe(true);
    for (const host of ["shop.ada.ng", "ebuy.ng.evil.com"]) expect(isMainHost(host, hosts)).toBe(false);
  });

  it("read the host name from a Host header", () => {
    expect(hostName("Shop.Ada.ng:443")).toBe("shop.ada.ng");
    expect(hostName("[::1]:3000")).toBe("[::1]");
    expect(hostName("ebuy.ng")).toBe("ebuy.ng");
  });
});
