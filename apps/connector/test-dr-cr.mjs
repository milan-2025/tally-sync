import axios from "axios";

const xml = `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY><IMPORTDATA>
    <REQUESTDESC>
      <REPORTNAME>All Masters</REPORTNAME>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY>
      </STATICVARIABLES>
    </REQUESTDESC>
    <REQUESTDATA>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="TestDebtor_Dr" ACTION="Create">
          <NAME>TestDebtor_Dr</NAME>
          <PARENT>Sundry Debtors</PARENT>
          <OPENINGBALANCE>-1000</OPENINGBALANCE>
        </LEDGER>
      </TALLYMESSAGE>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="TestDebtor_Cr" ACTION="Create">
          <NAME>TestDebtor_Cr</NAME>
          <PARENT>Sundry Debtors</PARENT>
          <OPENINGBALANCE>1000</OPENINGBALANCE>
        </LEDGER>
      </TALLYMESSAGE>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="TestCreditor_Dr" ACTION="Create">
          <NAME>TestCreditor_Dr</NAME>
          <PARENT>Sundry Creditors</PARENT>
          <OPENINGBALANCE>-1000</OPENINGBALANCE>
        </LEDGER>
      </TALLYMESSAGE>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="TestCreditor_Cr" ACTION="Create">
          <NAME>TestCreditor_Cr</NAME>
          <PARENT>Sundry Creditors</PARENT>
          <OPENINGBALANCE>1000</OPENINGBALANCE>
        </LEDGER>
      </TALLYMESSAGE>
    </REQUESTDATA>
  </IMPORTDATA></BODY>
</ENVELOPE>`;

async function test() {
  try {
    const res = await axios.post("http://localhost:9000", xml, {
      headers: { "Content-Type": "text/xml;charset=utf-8" },
    });
    console.log("CREATE RESPONSE:\n", res.data);
    
    // Now read them back
    const readXml = `<ENVELOPE>
      <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>TallySyncLedgersProbe2</ID>
      </HEADER>
      <BODY>
        <DESC>
          <STATICVARIABLES>
            <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
            <SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY>
            <SVTODATE>20260731</SVTODATE>
          </STATICVARIABLES>
          <TDL><TDLMESSAGE>
            <COLLECTION NAME="TallySyncLedgersProbe2" ISMODIFY="No">
              <TYPE>Ledger</TYPE>
              <FETCH>Name, Parent, ClosingBalance, OpeningBalance, IsDeemedPositive</FETCH>
            </COLLECTION>
          </TDLMESSAGE></TDL>
        </DESC>
      </BODY>
    </ENVELOPE>`;
    const res2 = await axios.post("http://localhost:9000", readXml, {
      headers: { "Content-Type": "text/xml;charset=utf-8" },
    });
    console.log("READ RESPONSE:\n", res2.data);
  } catch (err) {
    console.error("ERROR:\n", err.message);
  }
}

test();
