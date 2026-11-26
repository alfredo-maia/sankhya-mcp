package br.com.dm.sankhya.mcp;

import br.com.sankhya.extensions.actionbutton.ContextoAcao;
import br.com.sankhya.jape.vo.DynamicVO;
import br.com.sankhya.modelcore.actionbutton.ActionsButtonLoader;
import br.com.sankhya.modelcore.auth.AuthenticationInfo;
import br.com.sankhya.modelcore.auth.MGEAuthorizationManager;
import br.com.sankhya.modelcore.menu.ResourceIdFilter;
import br.com.sankhya.modelcore.util.EntityFacadeFactory;
import br.com.sankhya.ws.ServiceContext;
import java.math.BigDecimal;
import org.jdom.Element;

/** Explicitly enforces the authenticated ERP identity and native button permission. */
public final class ButtonAuthorization {
    public static String require(ContextoAcao action) throws Exception {
        return require(action, ModuleActivationAction.class.getName());
    }

    public static String require(ContextoAcao action, String expectedClassName) throws Exception {
        ServiceContext service = ServiceContext.getCurrent();
        AuthenticationInfo auth = AuthenticationInfo.getCurrentOrNull();
        if (service == null || auth == null || auth.getUserID() == null || action.getUsuarioLogado() == null
                || !(service.getAutentication() instanceof AuthenticationInfo)
                || ((AuthenticationInfo) service.getAutentication()).getUserID() == null
                || auth.getUserID().compareTo(((AuthenticationInfo) service.getAutentication()).getUserID()) != 0
                || auth.getUserID().compareTo(action.getUsuarioLogado()) != 0) {
            throw new SecurityException("Sessao autenticada do ERP obrigatoria; identidade divergente.");
        }
        Element request = service.getRequestBody();
        Element call = request == null ? null : request.getChild("javaCall");
        String id = call == null ? null : call.getAttributeValue("actionID");
        if (id == null || !id.matches("[1-9][0-9]*")) throw new SecurityException("Chamada nativa de botao obrigatoria.");
        DynamicVO button = (DynamicVO) EntityFacadeFactory.getDWFFacade()
            .findEntityByPrimaryKeyAsVO("BotaoAcao", new Object[] { new BigDecimal(id) });
        Element source = ActionsButtonLoader.getSource(button);
        Element config = source == null ? null : source.getChild("actionConfig");
        Element java = config == null ? null : config.getChild("javaCall");
        // O vinculo e garantido pelo cadastro (banco): classe e entityName do XML batem com a instancia do
        // botao. masterEntityName e opcional no executeJava nativo e algumas telas (ex.: telas adicionais)
        // nao o enviam; quando vier, precisa bater com a instancia.
        String master = call.getAttributeValue("masterEntityName");
        boolean bound = java != null && expectedClassName.equals(java.getAttributeValue("className"))
            && button.asString("NOMEINSTANCIA") != null
            && button.asString("NOMEINSTANCIA").equals(java.getAttributeValue("entityName"))
            && (master == null || master.trim().isEmpty() || button.asString("NOMEINSTANCIA").equals(master));
        String caller = auth.getUserID().stripTrailingZeros().toPlainString();
        // The native AccessControlUtil treats CODUSU=0 as SUP. Other users
        // must pass the resource/button domain, regardless of other role flags.
        boolean administrator = BigDecimal.ZERO.compareTo(auth.getUserID()) == 0;
        boolean permitted = false;
        if (!administrator && bound && button.asBoolean("CONTROLAACESSO")) {
            String resource = service.getResourceId();
            String filter = button.asString("RESOURCEID");
            if (resource != null && !resource.trim().isEmpty()
                    && new ResourceIdFilter(filter == null || filter.trim().isEmpty() ? null : filter).acept(resource)) {
                permitted = MGEAuthorizationManager.getMGEResourceAuthorization(resource + "." + id, auth.getUserID())
                    .hasAuthorization(MGEAuthorizationManager.SIGLA_CONSULTAR);
            }
        }
        ActivationPolicy.requireNativeAccess(caller, bound, button.asBoolean("CONTROLAACESSO"), administrator, permitted);
        // Preserve any administrator-configured extra restriction; absence uses native ACLs.
        String additional = System.getProperty("dm.mcp.moduleActivation.allowedUsers");
        if (additional != null) ActivationPolicy.requireUser(additional, caller);
        return caller;
    }
    /** actionID e instancia (NOMEINSTANCIA) do botao que originou a chamada atual; chamar apos require(). */
    public static String[] currentButton() throws Exception {
        ServiceContext service = ServiceContext.getCurrent();
        Element request = service == null ? null : service.getRequestBody();
        Element call = request == null ? null : request.getChild("javaCall");
        String id = call == null ? null : call.getAttributeValue("actionID");
        if (id == null || !id.matches("[1-9][0-9]*")) throw new SecurityException("Chamada nativa de botao obrigatoria.");
        DynamicVO button = (DynamicVO) EntityFacadeFactory.getDWFFacade()
            .findEntityByPrimaryKeyAsVO("BotaoAcao", new Object[] { new BigDecimal(id) });
        return new String[] { id, button.asString("NOMEINSTANCIA") };
    }
    private ButtonAuthorization() { }
}
