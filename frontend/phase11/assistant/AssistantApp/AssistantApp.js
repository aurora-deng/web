import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=74eb42af2b9b3227';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=74eb42af2b9b3227';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
