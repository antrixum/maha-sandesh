"""Builds seeds/pmc.json from docs/pmc-knowledge-graph.html (the PMC department graph) and the
additions below: PMC's own names for its departments, drafts of what each does, and the State
departments whose GRs usually concern it. Run it after changing either:

  python knowledge/seeds/build_pmc.py
"""
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
HTML = HERE.parent.parent / "docs" / "pmc-knowledge-graph.html"
SITE = "https://www.pmc.gov.in/en"

# slug: (Marathi name, other names, what it does (draft, until M.11c reads the RTI disclosures), State department codes)
DEPARTMENTS = {
    "bhavan": ("भवन रचना विभाग", ["Bhavan Rachna"], "designs, builds and renovates municipal buildings: schools, hospitals, fire stations, theatres and memorials", []),
    "building-development": ("बांधकाम विकास विभाग", ["Building Permission", "बांधकाम परवानगी"], "building permission, development plan, TDR, occupancy, unauthorised construction, UDCPR, green buildings", []),
    "accounts": ("मुख्य लेखा व वित्त विभाग", ["Chief Accounts And Finance Office", "मुख्य लेखा व वित्त अधिकारी"], "municipal budget, accounts, payments, financial statements and municipal bonds", []),
    "ce-project": ("मुख्य अभियंता (प्रकल्प)", ["Chief Engineer Project"], "large projects: flyovers, bridges, grade separators, parking and riverfront development", []),
    "census": ("शहर जनगणना कार्यालय", ["City Census Department"], "census work and population figures for the city", []),
    "cultural": ("सांस्कृतिक केंद्र", ["Cultural Centers"], "theatres, auditoriums, art galleries and their bookings", []),
    "disaster": ("आपत्ती व्यवस्थापन कक्ष", ["Disaster Management"], "flood, heavy rain and disaster plans, warnings and response, city CCTV", [41]),
    "drainage": ("ड्रेनेज विभाग", ["मलनिःसारण विभाग"], "sewers, drains, nalas, sewage treatment plants, drainage connections and river pollution control", []),
    "election": ("निवडणूक विभाग", ["Election"], "municipal elections, voter lists and special intensive revision", []),
    "electrical": ("विद्युत विभाग", ["Electrical"], "street lighting, solar projects, electric and gas crematoriums", []),
    "encroachment": ("अतिक्रमण विभाग", ["Encroachment Department", "अतिक्रमण निर्मूलन"], "removal of encroachments and illegal stalls, hawker zones and licences", []),
    "environment": ("पर्यावरण विभाग", ["Environment"], "environment status report, air quality, climate action plan, river festival", [4]),
    "estate-management": ("मालमत्ता व्यवस्थापन विभाग", ["Estate And Management Department"], "municipal land and property, leases, rents and amenity spaces", []),
    "evcell": ("विद्युत वाहन कक्ष", ["Electric vehicle Department"], "electric vehicle policy, charging stations and electric buses", []),
    "fire": ("अग्निशमन दल", ["Fire Brigade"], "fire fighting, fire safety audits and fire no-objection certificates", []),
    "garden": ("उद्यान विभाग", ["Garden", "Rajiv Gandhi Zoological Park & Wildlife Research Center"], "public gardens, parks and the Rajiv Gandhi zoo", []),
    "health": ("आरोग्य विभाग", ["Health", "Cattle Shield", "Medical Education Trust"], "municipal hospitals, immunisation, disease control, birth and death registration, food and animal health", [17]),
    "heritage": ("हेरिटेज सेल", ["Heritage"], "listed heritage buildings, their grading, conservation and heritage walks", []),
    "it": ("माहिती व तंत्रज्ञान विभाग", ["Information Technology"], "municipal websites, online services, PMC Care, e-office and SAP", []),
    "labour-welfare": ("कामगार कल्याण विभाग", ["Labour Welfare"], "welfare of municipal employees, minimum wages of contract workers and labour law", []),
    "local-body-tax": ("स्थानिक संस्था कर विभाग", ["LBT"], "local body tax assessment and recovery", []),
    "vehicle-depo": ("मोटार वाहन विभाग", ["Motor Vehicles"], "municipal vehicles, their purchase, repair and supply to departments", []),
    "secretary": ("नगरसचिव विभाग", ["Municipal Secretary"], "general body and committee meetings, their agendas, minutes and resolutions", []),
    "pmay": ("प्रधानमंत्री आवास योजना", ["PMAY"], "Pradhan Mantri Awas Yojana housing in the city", [9]),
    "primary": ("प्राथमिक शिक्षण विभाग", ["Primary Education"], "municipal primary schools, their teachers and midday meals", [49]),
    "road": ("पथ विभाग", ["Road"], "roads, footpaths, potholes, trenching permission, speed breakers, cycle tracks and street design", []),
    "secondary": ("माध्यमिक व तांत्रिक शिक्षण विभाग", ["Secondary and Technical Education"], "municipal secondary and technical schools, scholarships and e-learning", [49]),
    "skysign": ("आकाशचिन्ह व परवाना विभाग", ["Skysign"], "hoardings, advertisement and trade licences", []),
    "slum": ("झोपडपट्टी निर्मूलन व पुनर्वसन विभाग", ["Slum Eradication", "Chawl Department"], "slum service charges, transit camps and slum rehabilitation", []),
    "social-development": ("समाज विकास विभाग", ["Social Development"], "women and child welfare, vocational training, self-help groups and direct benefit transfers", [30]),
    "social-welfare": ("समाज कल्याण विभाग", ["Social Welfare", "Backward Cell"], "schemes for backward classes: housing, slum improvement, hostels and direct benefit transfers", [22]),
    "solid-waste-management": ("घनकचरा व्यवस्थापन विभाग", ["Solid Waste Management", "SWM"], "collection, segregation, transport and processing of waste, sweeping, public toilets, fines, Swachh Bharat", []),
    "sports": ("क्रीडा विभाग", ["Sports"], "sports complexes, swimming pools, grants and competitions", [42]),
    "ptax": ("कर आकारणी व कर संकलन विभाग", ["Taxation and Tax Collection Department"], "property tax assessment, concessions, billing and recovery", []),
    "tree": ("वृक्ष प्राधिकरण", ["Tree Authority Department", "वृक्ष प्राधिकरण विभाग"], "permission to cut, prune or transplant trees, tree census and plantation", []),
    "water": ("पाणीपुरवठा विभाग", ["Water Supply"], "drinking water supply, connections, meters, tankers, water cuts, purification plants and the 24x7 scheme", [28]),
}

# Acts on PMC's page: id, name, Marathi name, other names, departments they mainly concern
ACTS = [
    ("act/mmc-1949", "Maharashtra Municipal Corporations Act, 1949", "महाराष्ट्र महानगरपालिका अधिनियम, १९४९", ["MMC Act", "BPMC Act", "Bombay Provincial Municipal Corporations Act", "मुंबई प्रांतिक महानगरपालिका अधिनियम", "महानगरपालिका अधिनियम"], []),
    ("act/mrtp-1966", "Maharashtra Regional and Town Planning Act, 1966", "महाराष्ट्र प्रादेशिक व नगररचना अधिनियम, १९६६", ["MRTP Act", "नगररचना अधिनियम"], ["building-development"]),
    ("act/udcpr-2020", "Unified Development Control and Promotion Regulations, 2020", "एकत्रिकृत विकास नियंत्रण व प्रोत्साहन नियमावली", ["UDCPR", "युडीसीपीआर", "UDCPR Act"], ["building-development"]),
    ("act/land-acquisition", "Land Acquisition Act", "भूसंपादन अधिनियम", ["भूसंपादन कायदा"], []),
    ("act/arbitration-1996", "Arbitration and Conciliation Act, 1996", None, ["Arbitration and Conciliation Act", "लवाद अधिनियम"], []),
    ("act/mlrc-1966", "Maharashtra Land Revenue Code, 1966", "महाराष्ट्र जमीन महसूल संहिता, १९६६", ["Maharashtra Land Revenue Code", "MLRC", "जमीन महसूल संहिता", "जमीन महसूल अधिनियम"], []),
    ("act/posh-2013", "Sexual Harassment of Women at Workplace (Prevention, Prohibition and Redressal) Act, 2013", None, ["POSH Act", "Sexual Harassment of Women at Workplace"], []),
    ("act/rti-2005", "Right to Information Act, 2005", "माहितीचा अधिकार अधिनियम, २००५", ["Right to Information Act", "RTI Act", "माहिती अधिकार अधिनियम", "माहितीचा अधिकार"], []),
    ("act/pcpndt-1994", "Pre-Conception and Pre-Natal Diagnostic Techniques Act, 1994", None, ["PCPNDT Act", "PCPNDT", "Pre-Natal Diagnostic Techniques", "गर्भधारणापूर्व व प्रसवपूर्व निदानतंत्र"], ["health"]),
    ("act/trees-1975", "Maharashtra (Urban Areas) Protection and Preservation of Trees Act, 1975", "महाराष्ट्र (नागरी क्षेत्रे) झाडांचे संरक्षण व जतन अधिनियम, १९७५", ["Protection and Preservation of Trees Act", "Trees Act", "झाडांचे संरक्षण व जतन अधिनियम", "वृक्ष संवर्धन अधिनियम"], ["tree"]),
]


def main() -> None:
    page = HTML.read_text(encoding="utf-8")
    raw = re.search(r"const RAW=`\n(.*?)\n`", page, re.S)[1]
    links = re.search(r"const LINKS=`\n(.*?)\n`", page, re.S)[1]
    themes = dict(re.findall(r"(\w+):'([^']+)'", re.search(r"const THEMES=\{(.*?)\};", page, re.S)[1]))
    nodes = [{"id": "pmc", "org": "pmc", "kind": "organisation", "name": "Pune Municipal Corporation", "name_mr": "पुणे महानगरपालिका",
              "aliases": ["PMC", "पुणे मनपा", "Pune Mahanagarpalika"], "url": SITE}]
    nodes += [{"id": f"theme/{key}", "kind": "theme", "name": name} for key, name in themes.items()]
    edges: list[dict] = []
    ids: dict[str, str] = {}
    department = ""
    for line in raw.split("\n"):
        part = line.split("|")
        if part[0] == "D":
            department = part[1]
            mr, aliases, duties, codes = DEPARTMENTS[department]
            ids[department] = f"pmc/{department}"
            nodes.append({"id": ids[department], "org": "pmc", "kind": "department", "name": part[3], "name_mr": mr,
                          "aliases": aliases, "duties": duties, "state_depts": codes, "url": f"{SITE}/d/{department}"})
            edges.append({"from": ids[department], "to": "pmc", "type": "part_of", "basis": "stated"})
            continue
        key, name, theme_list, path, details = (part + [""] * 5)[:5]
        ids[key] = f"pmc/{department}/{key}"
        details = [d.strip() for d in details.split(";") if d.strip()]
        nodes.append({"id": ids[key], "org": "pmc", "kind": "item", "name": name, "url": SITE + path if path else None})
        edges.append({"from": ids[key], "to": ids[department], "type": "part_of", "basis": "stated"})
        edges += [{"from": ids[key], "to": f"theme/{t}", "type": "has_theme", "basis": "inferred"} for t in theme_list.split(",")]
        for n, detail in enumerate(details, start=1):
            nodes.append({"id": f"{ids[key]}/{n}", "org": "pmc", "kind": "item", "name": detail})
            edges.append({"from": f"{ids[key]}/{n}", "to": ids[key], "type": "part_of", "basis": "stated"})
    for line in links.split("\n"):
        a, b, reason, basis = line.split("|")
        edges.append({"from": ids[a], "to": ids[b], "type": "works_with", "reason": reason, "basis": "stated" if basis == "s" else "inferred"})
    for act, name, mr, aliases, _ in ACTS:
        nodes.append({"id": act, "kind": "act", "name": name, "name_mr": mr, "aliases": aliases})
    edges += [{"from": act, "to": f"pmc/{d}", "type": "works_with", "reason": "The department applies this law", "basis": "inferred"}
              for act, *_, departments in ACTS for d in departments]
    out = {"about": "Built by seeds/build_pmc.py; do not edit by hand.", "nodes": nodes, "edges": edges}
    (HERE / "pmc.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    kinds = {k: sum(n["kind"] == k for n in nodes) for k in dict.fromkeys(n["kind"] for n in nodes)}
    print(kinds, len(edges), "edges,", sum(e["type"] == "works_with" for e in edges), "works_with;", len(links.split(chr(10))), "links in the page")


if __name__ == "__main__":
    main()
