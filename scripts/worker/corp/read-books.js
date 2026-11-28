// worker/corp/read-books.js: reads the books and the sites: the corp, every division, the
// investors' offer, then every office and warehouse of each division's cities. 51.60 GB
// (getCorporation, getDivision, getInvestmentOffer, getOffice, getWarehouse at 10 GB each),
// under the 61.6 GB standing pad (plan/place.js CORP_PAD_GB). Five calls in one child: the
// lobe wants all of them every pass and the exec plus reply round trip is the slow part.
// Never add read-stock's two calls: 71.6 GB grows the pad.
// Gotcha: Division.type is a deprecated alias of `industry`; reading it (JSON or a clone
// does) prints a warning, so the copy goes by Object.keys and skips it unread.
// Never name hasWarehouse: 10 GB more for what getWarehouse says by throwing (no warehouse
// = null). getOffice throws until the Office API is owned: skip the city, keep the answer.
// Args: id, JSON [] (nothing). Answers once on CORP_REPLY: done data {corp, offer,
// divisions: {name: Division minus type}, sites: {name: {offices: {city: Office},
// warehouses: {city: Warehouse | null}}}}; ok false + why on a throw.

import { sendReply } from "/core/ports.js";
import { errorText } from "/core/helpers.js";

const FROM = "worker:corp-read-books";
const DIVISION_DEPRECATED = ["type"];

function withoutDeprecated(obj) {
  if (!obj || typeof obj !== "object") {
    return obj;
  }
  const out = {};
  for (const key of Object.keys(obj)) {
    if (DIVISION_DEPRECATED.includes(key)) {
      continue;
    }
    out[key] = obj[key];
  }
  return out;
}

/** @param {NS} ns */
export async function main(ns) {
  let id = ns.args[0];
  if (id === null || id === undefined) {
    id = "";
  }
  id = String(id);
  try {
    const corp = ns.corporation.getCorporation();
    const offer = ns.corporation.getInvestmentOffer();
    const divisions = {};
    const sites = {};
    for (const name of corp.divisions) {
      const division = withoutDeprecated(ns.corporation.getDivision(name));
      divisions[name] = division;
      const offices = {};
      const warehouses = {};
      let cities = [];
      if (Array.isArray(division.cities)) {
        cities = division.cities;
      }
      for (const city of cities) {
        let office = null;
        try {
          office = ns.corporation.getOffice(name, city);
        } catch {}
        if (office) {
          offices[city] = office;
        }
        try {
          warehouses[city] = ns.corporation.getWarehouse(name, city);
        } catch {
          warehouses[city] = null;
        }
      }
      sites[name] = { offices, warehouses };
    }
    await sendReply(
      ns,
      FROM,
      id,
      true,
      "",
      {
        corp,
        offer,
        divisions,
        sites,
      },
    );
  } catch (err) {
    await sendReply(
      ns,
      FROM,
      id,
      false,
      errorText(err),
      null,
    );
  }
}
