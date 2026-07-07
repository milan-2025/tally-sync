import axios from "axios";

const xml = `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY><IMPORTDATA>
    <REQUESTDESC>
      <REPORTNAME>Vouchers</REPORTNAME>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY>
        <SVFROMDATE>20260731</SVFROMDATE>
        <SVTODATE>20260731</SVTODATE>
      </STATICVARIABLES>
    </REQUESTDESC>
    <REQUESTDATA>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Payment" ACTION="Create" OBJVIEW="Accounting Voucher View">
          <DATE>20260731</DATE>
          <EFFECTIVEDATE>20260731</EFFECTIVEDATE>
          <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
          <NARRATION>Test payment</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Cash</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>100</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Aasas</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-100</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>
    </REQUESTDATA>
  </IMPORTDATA></BODY>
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
