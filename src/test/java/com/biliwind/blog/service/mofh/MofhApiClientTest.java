package com.biliwind.blog.service.mofh;

import com.biliwind.blog.service.mofh.MofhApiClient.ActionResult;
import com.biliwind.blog.service.mofh.MofhApiClient.CheckAvailableResult;
import com.biliwind.blog.service.mofh.MofhApiClient.CreateAccountResult;
import com.biliwind.blog.service.mofh.MofhApiClient.UserDomainsResult;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class MofhApiClientTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Test
    void parseCheckAvailableHandlesAvailableUnavailableAndError() {
        CheckAvailableResult available = MofhApiClient.parseCheckAvailableResponse("1");
        assertTrue(available.success());
        assertTrue(available.available());

        CheckAvailableResult taken = MofhApiClient.parseCheckAvailableResponse(" 0 ");
        assertTrue(taken.success());
        assertFalse(taken.available());

        CheckAvailableResult error = MofhApiClient.parseCheckAvailableResponse("Invalid API key");
        assertFalse(error.success());
        assertFalse(error.available());
        assertEquals("Invalid API key", error.message());
    }

    @Test
    void parseCreateAccountXmlExtractsStatusAndVpUsername() {
        String xml = """
                <createacct>
                  <result>
                    <status>1</status>
                    <statusmsg>Account Creation Complete!</statusmsg>
                    <options>
                      <vpusername>wblog_12345678</vpusername>
                    </options>
                  </result>
                </createacct>
                """;
        CreateAccountResult result = MofhApiClient.parseCreateAccountResponse(xml, MAPPER);
        assertTrue(result.success());
        assertEquals("wblog_12345678", result.vpUsername());
        assertEquals("Account Creation Complete!", result.message());
    }

    @Test
    void parseCreateAccountJsonExtractsStatusAndVpUsername() {
        String json = """
                {"result":[{"status":1,"statusmsg":"Created","options":{"vpusername":"wblog_87654321"}}]}
                """;
        CreateAccountResult result = MofhApiClient.parseCreateAccountResponse(json, MAPPER);
        assertTrue(result.success());
        assertEquals("wblog_87654321", result.vpUsername());
        assertEquals("Created", result.message());
    }

    @Test
    void parseCreateAccountRejectsXxeDoctype() {
        String xxe = """
                <!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
                <createacct><result><status>1</status><statusmsg>&xxe;</statusmsg></result></createacct>
                """;
        CreateAccountResult result = MofhApiClient.parseCreateAccountResponse(xxe, MAPPER);
        assertFalse(result.success());
    }

    @Test
    void parseActionResponseHandlesXmlAndJson() {
        ActionResult xmlOk = MofhApiClient.parseActionResponse(
                "<passwd><passwd><status>1</status><statusmsg>Password changed</statusmsg></passwd></passwd>",
                MAPPER);
        assertTrue(xmlOk.success());
        assertEquals("Password changed", xmlOk.message());

        ActionResult jsonFail = MofhApiClient.parseActionResponse(
                "{\"result\":[{\"status\":0,\"statusmsg\":\"User not found\"}]}",
                MAPPER);
        assertFalse(jsonFail.success());
        assertEquals("User not found", jsonFail.message());
    }

    @Test
    void parseUserDomainsHandlesPairsAndNull() {
        UserDomainsResult empty = MofhApiClient.parseUserDomainsResponse("null", MAPPER);
        assertTrue(empty.success());
        assertTrue(empty.domains().isEmpty());

        UserDomainsResult pairs = MofhApiClient.parseUserDomainsResponse(
                "[[\"ACTIVE\",\"blog.example.com\"],[\"SUSPENDED\",\"test.example.org\"]]",
                MAPPER);
        assertTrue(pairs.success());
        assertEquals(2, pairs.domains().size());
        assertEquals("blog.example.com", pairs.domains().get(0).domain());
        assertEquals("ACTIVE", pairs.domains().get(0).status());
        assertEquals("test.example.org", pairs.domains().get(1).domain());
        assertEquals("SUSPENDED", pairs.domains().get(1).status());
    }
}
