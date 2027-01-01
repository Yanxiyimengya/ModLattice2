import java.nio.file.*;
import java.util.*;
import net.minecraft.init.Bootstrap;
import net.minecraft.block.Block;
import net.minecraft.item.Item;
import net.minecraft.util.registry.IRegistry; // @13..

// Local build tool. Load unmodified vanilla registries, without Forge or a save.
public final class VanillaRegistry {
    private static void write(String key,Set<?> ids) throws Exception {
        List<String> rows=new ArrayList<>();
        for(Object id:ids)rows.add(id.toString());
        Collections.sort(rows);
        Files.write(Paths.get(key+".ids"),rows);
    }
    public static void main(String[] args) throws Exception {
        Bootstrap.register();
        write("item",Item.REGISTRY.getKeys()); // @..12
        write("block",Block.REGISTRY.getKeys()); // @..12
        write("item",IRegistry.ITEM.keySet()); // @13..
        write("block",IRegistry.BLOCK.keySet()); // @13..
    }
}
