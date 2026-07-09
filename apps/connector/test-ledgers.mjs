import axios from "axios";
import { XMLParser } from "fast-xml-parser";

const xml = `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>TallySyncLedgersProbe</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY>
        <SVTODATE>20991231</SVTODATE>
      </STATICVARIABLES>
      <TDL><TDLMESSAGE>
        <COLLECTION NAME="TallySyncLedgersProbe" ISMODIFY="No">
          <TYPE>Ledger</TYPE>
          <FETCH>Name, Parent, ClosingBalance, OpeningBalance, PartyGSTIN, StateName</FETCH>
        </COLLECTION>
      </TDLMESSAGE></TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

async function test() {
  try {
    const res = await axios.post("http://localhost:9000", xml, {
      headers: { "Content-Type": "text/xml;charset=utf-8" },
    });
    console.log("TALLY RESPONSE:\n", res.data);
  } catch (err) {
    console.error("ERROR:\n", err.message);
  }
}

test();
