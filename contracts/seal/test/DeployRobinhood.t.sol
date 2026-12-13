// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {Launcher} from "pot/Launcher.sol";
import {PlanAccess} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {OperatorSet} from "../src/OperatorSet.sol";
import {DeployRobinhood} from "../script/DeployRobinhood.s.sol";
import {TestDollar} from "../script/TestDollar.sol";

/// @notice The deploy script for Robinhood's test network (chain 46630) leaves a wired sales stack, in the Launcher's real mode,
/// on a dollar it makes or one it is given, refuses Ethereum and Sepolia (and, with no dollar named, any chain but 46630 and a local one), and records what a web build reads. The script is run
/// in-process on a chain id of 46630. One test function runs it in sequence on purpose: it reads the process environment, which
/// every test of this run shares (its variables carry a prefix of their own so no other deploy test touches them). Each refusal and
/// each wiring condition has a test of its own in `DeployRobinhoodRefusalsTest`, which reads no environment.
contract DeployRobinhoodTest is Test {
    string internal constant FILE = "deployments/deploy-robinhood-test.json";

    function _run() internal returns (string memory json) {
        if (vm.exists(FILE)) vm.removeFile(FILE);
        vm.setEnv("ROBINHOOD_FILE", FILE);
        new DeployRobinhood().run();
        json = vm.readFile(FILE);
        vm.removeFile(FILE);
    }

    function test_theDeployLeavesAWiredStackAndRecordsIt() public {
        vm.chainId(46_630);
        vm.setEnv("ROBINHOOD_DOLLAR", "0x0000000000000000000000000000000000000000");
        vm.setEnv("ROBINHOOD_SALES_OWNER", "0x0000000000000000000000000000000000000000");
        vm.setEnv("ROBINHOOD_PLATFORM", "0x0000000000000000000000000000000000000000");
        vm.setEnv("ROBINHOOD_PERIOD", "2592000");

        // 1. the defaults: a test dollar is made, and the broadcaster owns what is owned
        string memory json = _run();
        address deployer = vm.parseJsonAddress(json, ".deployer");
        AccessSales sales = AccessSales(vm.parseJsonAddress(json, ".sales"));
        Launcher launcher = Launcher(vm.parseJsonAddress(json, ".launcher"));
        PlanAccess access = PlanAccess(vm.parseJsonAddress(json, ".access"));
        OperatorSet operators = OperatorSet(vm.parseJsonAddress(json, ".operatorSet"));
        address dollar = vm.parseJsonAddress(json, ".quote");

        assertEq(vm.parseJsonUint(json, ".chainId"), 46_630);
        assertTrue(vm.parseJsonBool(json, ".dollarIsTest"));
        assertEq(TestDollar(dollar).decimals(), 6, "the dollar has the decimals every amount assumes");
        (IERC20 quote, address feeTo, uint16 feeBps, uint32 unit,) = launcher.platform();
        assertEq(address(quote), dollar, "the Launcher is in the dollar");
        assertEq(sales.quote(), dollar, "and so is the sales contract");
        assertEq(feeTo, deployer, "the join fee goes to the broadcaster unless told otherwise");
        assertEq(feeBps, 200);
        assertEq(unit, 7 days, "real mode: the real time unit");
        assertFalse(launcher.testNetwork(), "46630 is not one of the Launcher's test networks");
        assertEq(address(access.launcher()), address(launcher));
        assertEq(access.periodSeconds(), 30 days);
        assertEq(address(sales.planAccess()), address(access));
        assertEq(sales.owner(), deployer);
        assertEq(operators.owner(), deployer);
        assertEq(vm.parseJsonAddress(json, ".orders"), sales.orders());
        assertTrue(sales.orders().code.length > 0, "the signed-buy contract exists");
        assertEq(
            vm.parseJsonString(json, ".blocksFrom"),
            "script",
            "the blocks are the script's own until the receipts replace them"
        );
        // The same file feeds the web build's two readers: the pot's (chain id, launcher, quote) and the adapter's (access, block).
        assertEq(vm.parseJsonAddress(json, ".launcher"), address(launcher));

        // 2. an owner, a fee receiver and a period of its own
        vm.setEnv("ROBINHOOD_SALES_OWNER", vm.toString(address(0xBEEF)));
        vm.setEnv("ROBINHOOD_PLATFORM", vm.toString(address(0xFEE)));
        vm.setEnv("ROBINHOOD_PERIOD", "86400");
        json = _run();
        sales = AccessSales(vm.parseJsonAddress(json, ".sales"));
        assertEq(sales.owner(), address(0xBEEF));
        assertEq(OperatorSet(vm.parseJsonAddress(json, ".operatorSet")).owner(), address(0xBEEF));
        (, feeTo,,,) = Launcher(vm.parseJsonAddress(json, ".launcher")).platform();
        assertEq(feeTo, address(0xFEE));
        assertEq(PlanAccess(vm.parseJsonAddress(json, ".access")).periodSeconds(), 1 days);

        // 3. a dollar that already exists is used, and none is made
        TestDollar given = new TestDollar();
        vm.setEnv("ROBINHOOD_DOLLAR", vm.toString(address(given)));
        json = _run();
        assertEq(vm.parseJsonAddress(json, ".quote"), address(given));
        assertFalse(vm.parseJsonBool(json, ".dollarIsTest"));
        assertEq(AccessSales(vm.parseJsonAddress(json, ".sales")).quote(), address(given));

        // 4. a dollar with the wrong decimals is refused by the Launcher, so the deploy stops
        vm.setEnv("ROBINHOOD_DOLLAR", vm.toString(address(new EighteenDecimals())));
        DeployRobinhood wrongDollar = new DeployRobinhood();
        vm.expectRevert();
        wrongDollar.run();
        vm.stopBroadcast(); // the revert left the broadcast open

        // 5. Ethereum and Sepolia refuse a contract this size: the script does not even start
        vm.setEnv("ROBINHOOD_DOLLAR", "0x0000000000000000000000000000000000000000");
        for (uint256 i; i < 2; ++i) {
            vm.chainId(i == 0 ? 1 : 11_155_111);
            DeployRobinhood script = new DeployRobinhood();
            vm.expectRevert(DeployRobinhood.ChainTooSmall.selector);
            script.run();
        }

        // 6. no dollar named and not a known test chain (here Robinhood Chain's main network, through a mistyped node address): the
        // script stops before it broadcasts, and so does an over-large period
        vm.chainId(4663);
        DeployRobinhood main = new DeployRobinhood();
        vm.expectRevert(abi.encodeWithSelector(DeployRobinhood.NotATestChain.selector, 4663));
        main.run();
        vm.chainId(46_630);
        vm.setEnv("ROBINHOOD_PERIOD", vm.toString(uint256(type(uint64).max) + 1));
        DeployRobinhood tooLong = new DeployRobinhood();
        vm.expectRevert(abi.encodeWithSelector(DeployRobinhood.PeriodTooLong.selector, uint256(type(uint64).max) + 1));
        tooLong.run();
        vm.setEnv("ROBINHOOD_PERIOD", "2592000");

        // 7. a chain the Launcher counts as a test network (here the local one) is not what this deploy is for: it would run the
        // pot at a short time unit, so the stack is not as meant and the script stops before it writes its file
        vm.chainId(31_337);
        DeployRobinhood local = new DeployRobinhood();
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployRobinhood.NotWired.selector, "the Launcher counts this chain as a test network"
            )
        );
        local.run();
    }
}

/// @notice Each refusal and each wiring condition of the deploy on its own, from values alone: they read no environment, so they
/// can run beside the other tests of this run, and one failing does not hide the others.
contract DeployRobinhoodRefusalsTest is Test {
    DeployRobinhood internal script = new DeployRobinhood();
    address internal constant D = address(0xD011A2);
    address internal constant OWNER = address(0x0123);

    function _good() internal pure returns (DeployRobinhood.Wired memory) {
        return DeployRobinhood.Wired({
            launcherQuote: D,
            dollar: D,
            salesQuote: D,
            salesOwner: OWNER,
            orders: address(0x0AD),
            operatorsOwner: OWNER,
            wantedOwner: OWNER,
            launcherIsTest: false,
            accessPeriod: 30 days,
            wantedPeriod: 30 days
        });
    }

    function test_ethereumAndSepoliaAreRefusedWhateverElseIsSet() public {
        for (uint256 i; i < 2; ++i) {
            uint256 id = i == 0 ? 1 : 11_155_111;
            vm.expectRevert(DeployRobinhood.ChainTooSmall.selector);
            script.check(id, address(0), 1 days);
            vm.expectRevert(DeployRobinhood.ChainTooSmall.selector);
            script.check(id, D, 1 days);
        }
    }

    function test_withoutANamedDollarOnlyTheTestChainsAreAllowed() public {
        script.check(46_630, address(0), 1 days);
        script.check(31_337, address(0), 1 days);
        uint256[4] memory others = [uint256(4663), 42_161, 8453, 46_631];
        for (uint256 i; i < others.length; ++i) {
            vm.expectRevert(abi.encodeWithSelector(DeployRobinhood.NotATestChain.selector, others[i]));
            script.check(others[i], address(0), 1 days);
        }
    }

    function test_aNamedDollarMakesAnotherChainAllowedButNotEthereum() public view {
        script.check(4663, D, 1 days);
    }

    function test_aPeriodThatDoesNotFitSixtyFourBitsIsRefusedNotCutShort() public {
        script.check(46_630, address(0), type(uint64).max);
        uint256 over = uint256(type(uint64).max) + 1;
        vm.expectRevert(abi.encodeWithSelector(DeployRobinhood.PeriodTooLong.selector, over));
        script.check(46_630, address(0), over);
        // the value that used to come out as 1 after the cut
        vm.expectRevert(abi.encodeWithSelector(DeployRobinhood.PeriodTooLong.selector, over + 1));
        script.check(46_630, address(0), over + 1);
    }

    function test_aStackWiredAsMeantHasNoProblem() public view {
        assertEq(script.wiring(_good()), "");
    }

    function test_theLauncherInAnotherDollarIsAProblem() public view {
        DeployRobinhood.Wired memory w = _good();
        w.launcherQuote = address(0xBAD);
        assertEq(script.wiring(w), "the Launcher is not in the dollar");
    }

    function test_theSalesContractInAnotherDollarIsAProblem() public view {
        DeployRobinhood.Wired memory w = _good();
        w.salesQuote = address(0xBAD);
        assertEq(script.wiring(w), "the sales contract is not in the dollar");
    }

    function test_aSalesContractWithAnotherOwnerIsAProblem() public view {
        DeployRobinhood.Wired memory w = _good();
        w.salesOwner = address(0xBAD);
        assertEq(script.wiring(w), "the sales contract has another owner");
    }

    function test_noSignedBuyContractIsAProblem() public view {
        DeployRobinhood.Wired memory w = _good();
        w.orders = address(0);
        assertEq(script.wiring(w), "the sales contract made no signed-buy contract");
    }

    function test_anOperatorListWithAnotherOwnerIsAProblem() public view {
        DeployRobinhood.Wired memory w = _good();
        w.operatorsOwner = address(0xBAD);
        assertEq(script.wiring(w), "the operator list has another owner");
    }

    function test_aLauncherInTestModeIsAProblem() public view {
        DeployRobinhood.Wired memory w = _good();
        w.launcherIsTest = true;
        assertEq(script.wiring(w), "the Launcher counts this chain as a test network");
    }

    function test_anAdapterWithAnotherPeriodIsAProblem() public view {
        DeployRobinhood.Wired memory w = _good();
        w.accessPeriod = 1 days;
        assertEq(script.wiring(w), "the plan-access adapter has another period");
    }
}

/// @notice A dollar with 18 decimals, which the Launcher must refuse.
contract EighteenDecimals {
    function decimals() external pure returns (uint8) {
        return 18;
    }
}

/// @notice The test dollar: both permit forms with a signature, the faucet's daily limit, and the signing domain the web app
/// builds (name, version "1", chain id, the token's own address).
contract TestDollarTest is Test {
    TestDollar internal usd;
    uint256 internal constant OWNER_KEY = 0xA11CE;
    address internal owner;
    address internal constant SPENDER = address(0x5E11);

    function setUp() public {
        usd = new TestDollar();
        owner = vm.addr(OWNER_KEY);
    }

    function _digest(uint256 value, uint256 deadline) internal view returns (bytes32) {
        bytes32 typehash =
            keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Creaton Test Dollar"),
                keccak256("1"),
                block.chainid,
                address(usd)
            )
        );
        return keccak256(
            abi.encodePacked(
                "\x19\x01", domain, keccak256(abi.encode(typehash, owner, SPENDER, value, usd.nonces(owner), deadline))
            )
        );
    }

    function test_theFaucetGivesAThousandOnceADay() public {
        vm.prank(owner);
        usd.faucet();
        assertEq(usd.balanceOf(owner), 1000e6);
        vm.prank(owner);
        vm.expectRevert(TestDollar.FaucetTooSoon.selector);
        usd.faucet();
        vm.warp(block.timestamp + 1 days - 1);
        vm.prank(owner);
        vm.expectRevert(TestDollar.FaucetTooSoon.selector);
        usd.faucet();
        vm.warp(block.timestamp + 1);
        vm.prank(owner);
        usd.faucet();
        assertEq(usd.balanceOf(owner), 2000e6);
    }

    function test_bothPermitFormsSetTheAllowanceFromOneSignature() public {
        uint256 deadline = block.timestamp + 1 hours;
        // the standard form
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_KEY, _digest(5e6, deadline));
        usd.permit(owner, SPENDER, 5e6, deadline, v, r, s);
        assertEq(usd.allowance(owner, SPENDER), 5e6);
        // the bytes form, next nonce
        (v, r, s) = vm.sign(OWNER_KEY, _digest(7e6, deadline));
        usd.permit(owner, SPENDER, 7e6, deadline, abi.encodePacked(r, s, v));
        assertEq(usd.allowance(owner, SPENDER), 7e6);
        // a value of zero is allowed: it stops what a larger permit started
        (v, r, s) = vm.sign(OWNER_KEY, _digest(0, deadline));
        usd.permit(owner, SPENDER, 0, deadline, abi.encodePacked(r, s, v));
        assertEq(usd.allowance(owner, SPENDER), 0);
    }

    function test_aPermitIsRefusedWhenExpiredReusedOrSignedByAnother() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_KEY, _digest(5e6, deadline));
        usd.permit(owner, SPENDER, 5e6, deadline, abi.encodePacked(r, s, v));
        // the same signature again: its nonce is spent
        vm.expectRevert(TestDollar.PermitSignatureInvalid.selector);
        usd.permit(owner, SPENDER, 5e6, deadline, abi.encodePacked(r, s, v));
        // another key
        (v, r, s) = vm.sign(0xB0B, _digest(6e6, deadline));
        vm.expectRevert(TestDollar.PermitSignatureInvalid.selector);
        usd.permit(owner, SPENDER, 6e6, deadline, abi.encodePacked(r, s, v));
        // past its deadline
        (v, r, s) = vm.sign(OWNER_KEY, _digest(6e6, deadline));
        vm.warp(deadline + 1);
        vm.expectRevert(TestDollar.PermitDeadlinePassed.selector);
        usd.permit(owner, SPENDER, 6e6, deadline, abi.encodePacked(r, s, v));
    }

    function test_theSigningDomainIsTheOneTheWebAppBuilds() public view {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Creaton Test Dollar"),
                keccak256("1"),
                block.chainid,
                address(usd)
            )
        );
        assertEq(usd.DOMAIN_SEPARATOR(), expected);
        assertEq(usd.decimals(), 6);
    }
}
